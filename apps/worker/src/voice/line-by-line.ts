// Dialogue from any single-voice speech model (the AI SDK's speech interface):
// each turn is synthesized on its own and the lines are joined with short gaps.
// Plainer than native dialogue — turns are not shaped against each other, and
// the other host's |backchannels| are dropped.
import { estimatedSeconds, spokenTextForDisplay, type TurnKind } from '@newsroom/core';
import { APICallError, experimental_generateSpeech as generateSpeech, type SpeechModel } from 'ai';
import { MAX_AUDIO_LENGTH_RATIO } from '../podcast/budget.ts';
import { readCachedSegment, turnKey, writeCachedSegment } from '../podcast/cache.ts';
import {
  type DialogueAudio,
  type DialogueRequest,
  type DialogueTurn,
  type DialogueVoice,
  TtsAuthError,
  TtsProviderError,
  TtsQuotaError,
  TtsRequestError,
  TtsUnusableAudioError,
  type Usage,
} from './port.ts';
import { type PcmAudio, silence } from './wav.ts';

const SAMPLE_RATE = 24_000;
/** Kept comfortably below `episodeWorkflow`'s 60s activity `heartbeatTimeout`. */
const LINE_TIMEOUT_MS = 45_000;

/** Silence before a turn, by what it does: reactions come quickly, a change of subject waits. */
export function gapBeforeMs(previous: DialogueTurn, next: DialogueTurn): number {
  const quick: TurnKind[] = ['react'];
  const slow: TurnKind[] = ['transition', 'word', 'reflect'];
  if (next.kind && quick.includes(next.kind)) return 150;
  if (next.kind && slow.includes(next.kind)) return 350;
  return /[?？]\s*$/.test(previous.text) ? 200 : 260;
}

function speechError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  if (APICallError.isInstance(err)) {
    const status = err.statusCode ?? 0;
    if (status === 401 || status === 403) return new TtsAuthError(message);
    if (status === 429) {
      const after = Number(err.responseHeaders?.['retry-after']);
      return new TtsQuotaError(message, Number.isFinite(after) && after > 0 ? after * 1000 : undefined);
    }
    if (status >= 400 && status < 500 && status !== 408) return new TtsRequestError(message);
  }
  return new TtsProviderError(message);
}

export function lineByLineVoice(options: {
  provider: string;
  model: SpeechModel;
  modelId: string;
  /** Turns the provider's audio file into mono PCM at the given rate (ffmpeg in production). */
  decode: (audio: Uint8Array, sampleRate: number, signal?: AbortSignal) => Promise<PcmAudio>;
  /** Longest request, in characters; longer segments are split before they get here. */
  maxChars?: number;
}): DialogueVoice {
  const { provider, model, modelId, decode, maxChars = 4000 } = options;
  const lines = (req: DialogueRequest) =>
    req.turns.flatMap((turn) => {
      const text = spokenTextForDisplay(turn.text);
      return text === '' ? [] : [{ turn, text }];
    });
  const estimateUsage = (req: DialogueRequest): Usage => ({
    unit: 'characters',
    amount: lines(req).reduce((sum, l) => sum + l.text.length, 0),
  });

  return {
    id: `line-by-line:${provider}`,
    provider,
    model: modelId,
    limits: { maxTurns: 60, maxChars },
    estimateUsage,
    async synthesize(req: DialogueRequest): Promise<DialogueAudio> {
      req.onPerTurnLedger?.();
      const spoken = lines(req);
      const parts: Uint8Array[] = [];
      let previous: DialogueTurn | undefined;
      let billedChars = 0;
      for (const [idx, { turn, text }] of spoken.entries()) {
        const member = req.cast[turn.speaker];
        if (!member) throw new TtsRequestError(`No voice is cast for ${turn.speaker}`);
        const instructions = [member.style, turn.style].filter(Boolean).join('; ');
        const key = turnKey({
          adapter: `line-by-line:${provider}`,
          model: modelId,
          language: req.language,
          voiceId: member.voiceId,
          instructions,
          text,
        });
        const cached = req.cacheDir && !req.ignoreTurnCache ? readCachedSegment(req.cacheDir, key) : undefined;
        if (cached) {
          if (previous) parts.push(silence(gapBeforeMs(previous, turn), SAMPLE_RATE));
          parts.push(cached.pcm);
          previous = turn;
          req.onTurnProgress?.({ turnDone: idx + 1, turnTotal: spoken.length, cached: true });
          continue;
        }

        const lineEstimate: Usage = { unit: 'characters', amount: text.length };
        await req.beforeProviderCall?.(lineEstimate);
        const started = Date.now();
        let billed: Usage | undefined;
        let ok = false;
        let audio: PcmAudio;
        try {
          const timeout = AbortSignal.timeout(LINE_TIMEOUT_MS);
          let file: Uint8Array;
          try {
            const result = await generateSpeech({
              model,
              text,
              voice: member.voiceId,
              ...(instructions ? { instructions } : {}),
              abortSignal: req.abortSignal ? AbortSignal.any([req.abortSignal, timeout]) : timeout,
              maxRetries: 0,
            });
            file = result.audio.uint8Array;
          } catch (err) {
            if (req.abortSignal?.aborted) throw err;
            throw speechError(err);
          }
          // Once the provider returns bytes, those characters were billed even if decoding or length checks fail.
          billed = lineEstimate;
          billedChars += text.length;
          audio = await decode(file, SAMPLE_RATE, req.abortSignal);
          const actualSeconds = audio.pcm.length / 2 / SAMPLE_RATE;
          const expected = estimatedSeconds(text, req.language);
          // A line far shorter or runaway longer than its text is broken audio; never cache it.
          if (actualSeconds < expected * 0.3 || actualSeconds > expected * MAX_AUDIO_LENGTH_RATIO + 5) {
            throw new TtsUnusableAudioError(
              `The audio for one line of ${turn.speaker} is out of bounds (${actualSeconds.toFixed(1)}s vs ~${expected.toFixed(1)}s)`,
              billed,
            );
          }
          if (req.cacheDir) writeCachedSegment(req.cacheDir, key, audio);
          ok = true;
        } finally {
          req.recordProviderCall?.({ billed, estimated: lineEstimate, ms: Date.now() - started, ok });
        }
        if (previous) parts.push(silence(gapBeforeMs(previous, turn), SAMPLE_RATE));
        parts.push(audio.pcm);
        previous = turn;
        req.onTurnProgress?.({ turnDone: idx + 1, turnTotal: spoken.length, cached: false });
      }
      return {
        pcm: Buffer.concat(parts),
        sampleRate: SAMPLE_RATE,
        usage: req.cacheDir ? { unit: 'characters', amount: billedChars } : estimateUsage(req),
        provider,
        model: modelId,
      };
    },
  };
}

// Dialogue from any single-voice speech model (the AI SDK's speech interface):
// each turn is synthesized on its own and the lines are joined with short gaps.
// Plainer than native dialogue — turns are not shaped against each other, and
// the other host's |backchannels| are dropped.
import { estimatedSeconds, spokenTextForDisplay, type TurnKind } from '@newsroom/core';
import { APICallError, experimental_generateSpeech as generateSpeech, type SpeechModel } from 'ai';
import { audioOutOfBounds } from '../podcast/budget.ts';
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
import { type PcmAudio, pcmSeconds, silence } from './wav.ts';

const SAMPLE_RATE = 24_000;
/**
 * A line that has not come back by then is abandoned (and retried by the activity). It does not guard the
 * activity's 60 s heartbeatTimeout: synthesizeEpisode heartbeats on a 10 s timer whatever a request does.
 */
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

/**
 * Whether the provider answered at all. A refusal (an HTTP status, or MiniMax's code in a 200 reply) bills
 * nothing; no answer — our timeout, a cancellation, a dropped connection — may still have been finished
 * and billed on the provider's side (2026-12-13: every DarkWake attempt slept with a line in flight).
 */
const answered = (err: unknown): boolean => APICallError.isInstance(err) && err.statusCode !== undefined;

/** The characters the provider says it billed, when it says (MiniMax: `extra_info.usage_characters`). */
function reportedUsage(metadata: Record<string, unknown> | undefined): Usage | undefined {
  const characters = metadata?.usageCharacters;
  return typeof characters === 'number' && Number.isFinite(characters) && characters >= 0
    ? { unit: 'characters', amount: characters }
    : undefined;
}

export function lineByLineVoice(options: {
  provider: string;
  model: SpeechModel;
  modelId: string;
  /** Turns the provider's audio file into mono PCM at the given rate (ffmpeg in production). */
  decode: (audio: Uint8Array, sampleRate: number, signal?: AbortSignal) => Promise<PcmAudio>;
  /** Longest request, in characters; longer segments are split before they get here. */
  maxChars?: number;
  /**
   * What the provider bills for a text, for the budget check before a call and for a call whose own
   * count never came back (default: its length; MiniMax counts a Chinese character twice).
   */
  billedCharacters?: (text: string) => number;
}): DialogueVoice {
  const { provider, model, modelId, decode, maxChars = 4000, billedCharacters = (text) => text.length } = options;
  const lines = (req: DialogueRequest) =>
    req.turns.flatMap((turn) => {
      const text = spokenTextForDisplay(turn.text);
      return text === '' ? [] : [{ turn, text }];
    });
  const estimateUsage = (req: DialogueRequest): Usage => ({
    unit: 'characters',
    amount: lines(req).reduce((sum, l) => sum + billedCharacters(l.text), 0),
  });
  /** Each spoken line with its cast, cache key, and the cached audio that may stand in for buying it. */
  const prepared = (req: DialogueRequest) =>
    lines(req).map(({ turn, text }) => {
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
        sampleRate: SAMPLE_RATE,
      });
      const expected = estimatedSeconds(text, req.language);
      // A line on disk is held to the same bounds as a line just bought: a file cut short is made again.
      const onDisk = req.cacheDir ? readCachedSegment(req.cacheDir, key, SAMPLE_RATE) : undefined;
      const cached = onDisk && !audioOutOfBounds(pcmSeconds(onDisk), expected) ? onDisk : undefined;
      return { turn, text, member, instructions, key, expected, cached };
    });
  // Only the lines with no usable cached audio are still to buy; the rest were paid for when
  // they were made and are already in the ledger the budget is checked against.
  const estimatePendingUsage = (req: DialogueRequest): Usage => ({
    unit: 'characters',
    amount: prepared(req).reduce((sum, l) => sum + (l.cached ? 0 : billedCharacters(l.text)), 0),
  });

  return {
    id: `line-by-line:${provider}`,
    provider,
    model: modelId,
    limits: { maxTurns: 60, maxChars },
    estimateUsage,
    estimatePendingUsage,
    async synthesize(req: DialogueRequest): Promise<DialogueAudio> {
      req.onPerTurnLedger?.();
      const spoken = prepared(req);
      const parts: Uint8Array[] = [];
      let previous: DialogueTurn | undefined;
      let billedChars = 0;
      for (const [idx, { turn, text, member, instructions, key, expected, cached }] of spoken.entries()) {
        if (cached) {
          if (previous) parts.push(silence(gapBeforeMs(previous, turn), SAMPLE_RATE));
          parts.push(cached.pcm);
          previous = turn;
          req.onTurnProgress?.({ turnDone: idx + 1, turnTotal: spoken.length, cached: true });
          continue;
        }

        const lineEstimate: Usage = { unit: 'characters', amount: billedCharacters(text) };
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
            // Bytes back: the line is billed even if decoding or the length check fails. The provider's
            // own count when it gives one (the AI SDK passes it on only as provider metadata).
            billed = reportedUsage(result.providerMetadata?.[provider]) ?? lineEstimate;
          } catch (err) {
            if (!answered(err)) billed = lineEstimate;
            if (req.abortSignal?.aborted) throw err;
            throw speechError(err);
          }
          billedChars += billed.amount;
          audio = await decode(file, SAMPLE_RATE, req.abortSignal);
          const actualSeconds = pcmSeconds(audio);
          // A line far shorter or runaway longer than its text is broken audio; never cache it. Only this
          // line is bought again: the ones before it are on disk.
          if (audioOutOfBounds(actualSeconds, expected)) {
            throw new TtsUnusableAudioError(
              `The audio for one line of ${turn.speaker} is out of bounds (${actualSeconds.toFixed(1)}s vs ~${expected.toFixed(1)}s)`,
              billed,
              key,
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
        // What this call bought; lines taken from the cache cost nothing.
        usage: { unit: 'characters', amount: billedChars },
        provider,
        model: modelId,
      };
    },
  };
}

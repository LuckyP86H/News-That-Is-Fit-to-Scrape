// Dialogue from any single-voice speech model (the AI SDK's speech interface):
// each turn is synthesized on its own and the lines are joined with short gaps.
// Plainer than native dialogue — turns are not shaped against each other, and
// the other host's |backchannels| are dropped.
import { estimatedSeconds, spokenTextForDisplay, type TurnKind } from '@newsroom/core';
import { APICallError, experimental_generateSpeech as generateSpeech, type SpeechModel } from 'ai';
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
const LINE_TIMEOUT_MS = 2 * 60_000;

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
      const parts: Uint8Array[] = [];
      let previous: DialogueTurn | undefined;
      for (const { turn, text } of lines(req)) {
        const member = req.cast[turn.speaker];
        if (!member) throw new TtsRequestError(`No voice is cast for ${turn.speaker}`);
        const instructions = [member.style, turn.style].filter(Boolean).join('; ');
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
        const audio = await decode(file, SAMPLE_RATE, req.abortSignal);
        if (previous) parts.push(silence(gapBeforeMs(previous, turn), SAMPLE_RATE));
        parts.push(audio.pcm);
        // A line shorter than a fraction of its text is broken audio, not fast speech.
        if (audio.pcm.length / 2 / SAMPLE_RATE < estimatedSeconds(text, req.language) * 0.3) {
          throw new TtsUnusableAudioError(
            `The audio for one line of ${turn.speaker} is far too short`,
            estimateUsage(req),
          );
        }
        previous = turn;
      }
      return {
        pcm: Buffer.concat(parts),
        sampleRate: SAMPLE_RATE,
        usage: estimateUsage(req),
        provider,
        model: modelId,
      };
    },
  };
}

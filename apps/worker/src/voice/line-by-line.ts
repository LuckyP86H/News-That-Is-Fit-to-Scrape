// Dialogue from any single-voice speech model (the AI SDK's speech interface):
// each turn is synthesized on its own, then mixed into one conversation
// (conversation.ts): every line trimmed and levelled, gaps that follow what a
// turn does, a low room tone between lines, and the other host's |backchannels|
// voiced by that host, quietly, at a pause in the line.
import { estimatedSeconds, spokenTextForDisplay } from '@newsroom/core';
import { APICallError, experimental_generateSpeech as generateSpeech, type SpeechModel } from 'ai';
import { trimSilence } from '../podcast/audio.ts';
import { audioOutOfBounds } from '../podcast/budget.ts';
import { readCachedSegment, turnKey, writeCachedSegment } from '../podcast/cache.ts';
import {
  BACKCHANNEL_GAIN,
  backchannelAt,
  backchannelsOf,
  conversationGapMs,
  levelLine,
  overlay,
  roomTone,
  seedOf,
} from './conversation.ts';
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
import { type PcmAudio, pcmSeconds } from './wav.ts';

const SAMPLE_RATE = 24_000;
/**
 * A line that has not come back by then is abandoned (and retried by the activity). It does not guard the
 * activity's 60 s heartbeatTimeout: synthesizeEpisode heartbeats on a 10 s timer whatever a request does.
 */
const LINE_TIMEOUT_MS = 45_000;

/** Silence before a turn, by what it does (`conversationGapMs`). */
export const gapBeforeMs = conversationGapMs;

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
  /** A turn's text as this provider reads it (default: every tag and backchannel removed). */
  speechText?: (text: string) => string;
  /** Send the show language with each line (providers that take a language hint, such as MiniMax). */
  sendLanguage?: boolean;
  /** Voice the other host's |backchannels| under the line (default on). */
  backchannels?: boolean;
  /**
   * Whether the provider follows style instructions. One that ignores them (MiniMax) is not sent them,
   * and they stay out of its cache key, so changing a host's style buys no line again.
   */
  takesInstructions?: boolean;
}): DialogueVoice {
  const {
    provider,
    model,
    modelId,
    decode,
    maxChars = 4000,
    billedCharacters = (text) => text.length,
    speechText = spokenTextForDisplay,
    sendLanguage = false,
    backchannels = true,
    takesInstructions = true,
  } = options;
  /** The other host: who says a backchannel inside this speaker's turn. */
  const listenerOf = (req: DialogueRequest, speaker: string) => Object.keys(req.cast).find((name) => name !== speaker);
  /**
   * Every clip to synthesize: each turn's line, then the backchannels inside it,
   * spoken by the listener. A backchannel is a clip of its own, so the same
   * "Mm-hmm." in the same voice is bought once and taken from the cache after.
   */
  const lines = (req: DialogueRequest) =>
    req.turns.flatMap((turn, index) => {
      const text = speechText(turn.text);
      if (text === '' || spokenTextForDisplay(turn.text) === '') return [];
      const listener = listenerOf(req, turn.speaker);
      const reactions =
        backchannels && listener
          ? backchannelsOf(turn.text, req.language).map((b) => ({
              turn: { speaker: listener, text: b.say, kind: 'react' } as DialogueTurn,
              text: b.say,
              index,
              at: b.at,
            }))
          : [];
      return [{ turn: turn as DialogueTurn, text, index, at: undefined as number | undefined }, ...reactions];
    });
  const estimateUsage = (req: DialogueRequest): Usage => ({
    unit: 'characters',
    // The same line in the same voice is bought once, as in estimatePendingUsage.
    amount: [...new Map(lines(req).map((l) => [`${l.turn.speaker}\0${l.text}`, l] as const)).values()].reduce(
      (sum, l) => sum + billedCharacters(l.text),
      0,
    ),
  });
  /** Each spoken line with its cast, cache key, and the cached audio that may stand in for buying it. */
  const prepared = (req: DialogueRequest) =>
    lines(req).map(({ turn, text, index, at }) => {
      const member = req.cast[turn.speaker];
      if (!member) throw new TtsRequestError(`No voice is cast for ${turn.speaker}`);
      const instructions = takesInstructions ? [member.style, turn.style].filter(Boolean).join('; ') : '';
      const key = turnKey({
        adapter: `line-by-line:${provider}`,
        model: modelId,
        language: req.language,
        voiceId: member.voiceId,
        instructions,
        ...(member.speed !== undefined && member.speed !== 1 ? { speed: member.speed } : {}),
        text,
        sampleRate: SAMPLE_RATE,
      });
      const expected = estimatedSeconds(text, req.language);
      // A line on disk is held to the same bounds as a line just bought: a file cut short is made again.
      const onDisk = req.cacheDir ? readCachedSegment(req.cacheDir, key, SAMPLE_RATE) : undefined;
      const cached = onDisk && !audioOutOfBounds(pcmSeconds(onDisk), expected) ? onDisk : undefined;
      return { turn, text, member, instructions, key, expected, cached, index, at };
    });
  /** One clip per cache key: the same backchannel in the same voice is bought once per request. */
  const unique = <T extends { key: string }>(items: T[]): T[] => [
    ...new Map(items.map((item) => [item.key, item] as const)).values(),
  ];
  // Only the lines with no usable cached audio are still to buy; the rest were paid for when
  // they were made and are already in the ledger the budget is checked against.
  const estimatePendingUsage = (req: DialogueRequest): Usage => ({
    unit: 'characters',
    amount: unique(prepared(req)).reduce((sum, l) => sum + (l.cached ? 0 : billedCharacters(l.text)), 0),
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
      let billedChars = 0;
      /** Each clip's audio, trimmed to its speech and levelled, in the order of `spoken`. */
      const clips: PcmAudio[] = [];
      const bought = new Map<string, PcmAudio>();
      for (const [idx, { turn, text, member, instructions, key, expected, cached }] of spoken.entries()) {
        const again = cached ?? bought.get(key);
        if (again) {
          clips.push(levelLine(trimSilence(again)));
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
              ...(member.speed !== undefined ? { speed: member.speed } : {}),
              ...(instructions ? { instructions } : {}),
              ...(sendLanguage ? { language: req.language } : {}),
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
          // The cache keeps the audio as the provider sent it; trimming and levelling are redone on read.
          if (req.cacheDir) writeCachedSegment(req.cacheDir, key, audio);
          ok = true;
        } finally {
          req.recordProviderCall?.({ billed, estimated: lineEstimate, ms: Date.now() - started, ok });
        }
        bought.set(key, audio);
        clips.push(levelLine(trimSilence(audio)));
        req.onTurnProgress?.({ turnDone: idx + 1, turnTotal: spoken.length, cached: false });
      }

      // Mix: each line in turn order, its backchannels laid under it, room tone in the gaps.
      const parts: Uint8Array[] = [];
      let previous: DialogueTurn | undefined;
      spoken.forEach((clip, i) => {
        if (clip.at !== undefined) return;
        let line = clips[i] as PcmAudio;
        spoken.forEach((reaction, j) => {
          if (reaction.at === undefined || reaction.index !== clip.index) return;
          const reactionClip = clips[j] as PcmAudio;
          line = overlay(line, reactionClip, backchannelAt(line, reactionClip, reaction.at), BACKCHANNEL_GAIN);
        });
        if (previous) {
          parts.push(roomTone(gapBeforeMs(previous, clip.turn), SAMPLE_RATE, seedOf(clip.text)));
        }
        parts.push(line.pcm);
        previous = clip.turn;
      });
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

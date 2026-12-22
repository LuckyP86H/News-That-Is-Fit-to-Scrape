// The only thing the pipeline knows about a speech provider (design Section
// 5.2). A provider is an adapter behind this port, picked per language in
// config/podcast.json; changing vendor changes the adapter and the config.
import type { PodcastLanguage, TurnKind } from '@newsroom/core';

export type Language = PodcastLanguage;

export interface CastMember {
  voiceId: string;
  /** Standing delivery direction for this host. */
  style?: string;
  /** Reading speed, 1 (the default) being the voice's own pace. Only a line-by-line provider applies it. */
  speed?: number;
  /** A name the provider accepts when it cannot take the host's own (e.g. Chinese names). */
  apiName?: string;
}

export interface DialogueTurn {
  speaker: string;
  /** Spoken words with the script's markup: `<short pause>`, `<laugh>`, `|mhm|`. */
  text: string;
  /** Direction for this line only. */
  style?: string;
  /** What the turn does; adapters that stitch lines use it to pace the gaps. */
  kind?: TurnKind;
}

export interface TurnSynthesisProgress {
  turnDone: number;
  turnTotal: number;
  cached: boolean;
}

export interface ProviderCallRecord {
  /**
   * What the provider billed, or may have billed: its own count when it reports one, else the estimate when
   * audio arrived (even unusable audio) or when no answer came back (a timeout or cancellation the provider
   * may still have finished). Absent only when the provider answered with a refusal, which bills nothing.
   */
  billed?: Usage;
  estimated: Usage;
  ms: number;
  ok: boolean;
}

export interface DialogueRequest {
  language: Language;
  /** Speaker name → voice. */
  cast: Record<string, CastMember>;
  /** One segment (a story block), not a whole episode. */
  turns: DialogueTurn[];
  abortSignal?: AbortSignal;
  /** Optional directory for atomic per-turn WAV caching (`lineByLineVoice`). */
  cacheDir?: string;
  /** Per-turn progress, carried in the activity's heartbeat details. */
  onTurnProgress?: (progress: TurnSynthesisProgress) => void;
  /** Pre-request hook for per-turn budget checks, cancellation, and rate-limit spacing. */
  beforeProviderCall?: (estimated: Usage) => Promise<void>;
  /**
   * Called by an adapter that makes a request line by line: it reports every provider HTTP call through
   * `recordProviderCall` and holds every line to the length bounds itself, so the caller neither records
   * the request again nor re-checks (and re-buys) the stitched whole.
   */
  onPerTurnLedger?: () => void;
  /** Immediate per-request ledger hook so partial-segment failures still record real provider spend. */
  recordProviderCall?: (call: ProviderCallRecord) => void;
}

export interface Usage {
  unit: 'characters' | 'utf8-bytes' | 'audio-tokens' | 'seconds';
  /** Output billed in `unit`. */
  amount: number;
  /** Input billed separately (for example text tokens), when the provider does. */
  inputAmount?: number;
}

export interface DialogueAudio {
  /** Mono signed 16-bit little-endian samples. */
  pcm: Uint8Array;
  sampleRate: number;
  usage: Usage;
  provider: string;
  model: string;
}

export interface DialogueVoice {
  /** 'gemini-dialogue', 'line-by-line:google', ... */
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  readonly limits: { maxTurns: number; maxChars: number };
  /** What a request is expected to bill, for the budget check before the call. */
  estimateUsage(req: DialogueRequest): Usage;
  /**
   * What a request still has to buy, for the budget check before it starts: an adapter that reuses
   * cached work (line by line, from `req.cacheDir`) leaves the already-paid part out, so resuming a
   * mostly cached segment is not refused for reserving its cached lines a second time. Absent means
   * the whole request is still to buy (`estimateUsage`).
   */
  estimatePendingUsage?(req: DialogueRequest): Usage;
  synthesize(req: DialogueRequest): Promise<DialogueAudio>;
}

/** The provider refused the key. Retrying cannot help. */
export class TtsAuthError extends Error {
  override readonly name = 'TtsAuthError';
}

/** Rate or quota limit. `retryAfterMs` is the provider's own hint, when it gives one. */
export class TtsQuotaError extends Error {
  override readonly name = 'TtsQuotaError';
  readonly retryAfterMs: number | undefined;
  constructor(message: string, retryAfterMs?: number) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

/** The provider rejected this request as invalid. The same request will be rejected again. */
export class TtsRequestError extends Error {
  override readonly name = 'TtsRequestError';
}

/** A server error, a timeout or unusable audio: worth trying again. */
export class TtsProviderError extends Error {
  override readonly name = 'TtsProviderError';
}

/**
 * Audio arrived but cannot be used, its length being far from what the text
 * needs. It is billed all the same, and the same request tends to do it again.
 */
export class TtsUnusableAudioError extends Error {
  override readonly name = 'TtsUnusableAudio';
  /** What the provider billed, when the audio never reached the caller. */
  readonly usage: Usage | undefined;
  /**
   * The cache key of the one line that came back unusable, from an adapter that makes a request line by
   * line. The lines before it are cached, so trying again buys this line alone.
   */
  readonly line: string | undefined;
  constructor(message: string, usage?: Usage, line?: string) {
    super(message);
    this.usage = usage;
    this.line = line;
  }
}

/** Characters of speakable text in a request. */
export function requestChars(req: DialogueRequest): number {
  return req.turns.reduce((sum, t) => sum + t.text.length, 0);
}

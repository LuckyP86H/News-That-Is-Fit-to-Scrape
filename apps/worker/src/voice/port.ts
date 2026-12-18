// The only thing the pipeline knows about a speech provider (design Section
// 5.2). A provider is an adapter behind this port, picked per language in
// config/podcast.json; changing vendor changes the adapter and the config.
import type { PodcastLanguage, TurnKind } from '@newsroom/core';

export type Language = PodcastLanguage;

export interface CastMember {
  voiceId: string;
  /** Standing delivery direction for this host. */
  style?: string;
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
  /** Populated whenever the provider produced a billable response (even if audio duration was unusable). */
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
  /** When true, skip reading existing per-turn cache entries (used after a whole-segment length-bounds failure). */
  ignoreTurnCache?: boolean;
  /** Per-turn heartbeat hook so multi-turn segments stay alive inside Temporal's heartbeat timeout. */
  onTurnProgress?: (progress: TurnSynthesisProgress) => void;
  /** Pre-request hook for per-turn budget checks, cancellation, and rate-limit spacing. */
  beforeProviderCall?: (estimated: Usage) => Promise<void>;
  /** Marks that this adapter reports every provider HTTP call through `recordProviderCall`. */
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
  constructor(message: string, usage?: Usage) {
    super(message);
    this.usage = usage;
  }
}

/** Characters of speakable text in a request. */
export function requestChars(req: DialogueRequest): number {
  return req.turns.reduce((sum, t) => sum + t.text.length, 0);
}

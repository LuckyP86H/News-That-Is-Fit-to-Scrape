// Phase 3: the only thing the podcast pipeline knows about speech synthesis
// (design §5.2). Providers are adapters behind this port, chosen per language
// in config/podcast.yaml — switching provider is a config change, not a code
// change (the OpenFeature pattern). Keep this file dependency-free.
import type { PodcastLanguage } from '@newsroom/core';

export type Language = PodcastLanguage;

export interface CastMember {
  voiceId: string;
  /** Standing delivery direction for this host, e.g. 'warm, curious, a little wry'. */
  style?: string;
}

export interface DialogueTurn {
  speaker: string;
  /** Text to speak, after the pronunciation lexicon was applied. May contain `[short pause]`/`[pause]` markup. */
  text: string;
  /** Per-turn delivery direction. */
  style?: string;
}

export interface DialogueRequest {
  language: Language;
  /** Speaker name → voice. */
  cast: Record<string, CastMember>;
  /** One segment (a story block), never a whole episode. */
  turns: DialogueTurn[];
  abortSignal?: AbortSignal;
}

export type UsageUnit = 'characters' | 'utf8-bytes' | 'audio-tokens' | 'seconds';

export interface Usage {
  unit: UsageUnit;
  amount: number;
}

export interface DialogueAudio {
  /** 16-bit little-endian mono PCM. */
  pcm: Uint8Array;
  sampleRate: number;
  usage: Usage;
  provider: string;
  model: string;
  /**
   * Start offset of each input turn in seconds, when the adapter knows it
   * exactly (line-by-line does; native dialogue models don't). Absent means
   * the transcript estimates turn starts from text length.
   */
  turnOffsetsSec?: number[];
}

export interface DialogueVoice {
  /** 'gemini-dialogue' | 'elevenlabs-dialogue' | 'line-by-line:minimax' | 'fake' ... */
  readonly id: string;
  readonly model: string;
  /** Per-request limits; the caller splits a segment that exceeds them. */
  readonly limits: { maxTurns: number; maxChars: number };
  synthesize(req: DialogueRequest): Promise<DialogueAudio>;
}

/** Per-language voice settings from config/podcast.yaml. */
export interface LanguageVoiceConfig {
  adapter: 'gemini-dialogue' | 'elevenlabs-dialogue' | 'line-by-line' | 'fake';
  model: string;
  /** For line-by-line: which single-voice provider ('minimax' | 'elevenlabs' | 'gemini'). */
  provider?: string;
  cast: Record<string, CastMember>;
}

export interface PriceEntry {
  unit: UsageUnit;
  /** USD per one million units; 0 = free tier. */
  perMillion: number;
}

export interface PodcastConfig {
  languages: Partial<Record<Language, LanguageVoiceConfig>>;
  /** Hosted text model for the script writer and checker (e.g. a Gemini Flash model ID). */
  scriptModel: string;
  deepStories: number;
  targetMinutes: number;
  budget: { monthlyCapUsd: number };
  prices: Record<string, PriceEntry>;
}

export interface PodcastSecrets {
  googleApiKey?: string;
  elevenLabsApiKey?: string;
  miniMaxApiKey?: string;
  miniMaxGroupId?: string;
}

/** Provider quota/rate limit (HTTP 429). Retryable with backoff; NEVER a reason to switch to a paid provider. */
export class VoiceQuotaError extends Error {
  override name = 'VoiceQuotaError';
}

/** Missing key, bad auth (401/403), unknown adapter: non-retryable, fails the episode loudly. */
export class VoiceConfigError extends Error {
  override name = 'VoiceConfigError';
}

/** Any other provider failure (5xx, malformed audio): retryable. */
export class VoiceProviderError extends Error {
  override name = 'VoiceProviderError';
}

// The podcast's non-secret settings (config/podcast.json) and its curated
// writing files (content/podcast/): show bibles and the pronunciation lexicon.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PODCAST_LANGUAGES, type PodcastLanguage } from '@newsroom/core';
import { z } from 'zod';
import { configPath } from '../config.ts';

const VoiceConfig = z.discriminatedUnion('adapter', [
  z.object({ adapter: z.literal('gemini-dialogue'), model: z.string().min(1) }),
  z.object({ adapter: z.literal('line-by-line'), provider: z.string().min(1), model: z.string().min(1) }),
  /** MiniMax T2A v2, line by line. Key in MINIMAX_API_KEY; MINIMAX_API_HOST for the mainland host. */
  z.object({ adapter: z.literal('minimax'), model: z.string().min(1) }),
  z.object({ adapter: z.literal('fake'), model: z.string().min(1).default('fake-voice') }),
]);
export type VoiceConfig = z.infer<typeof VoiceConfig>;

const Host = z.object({
  name: z.string().min(1),
  voiceId: z.string().min(1),
  apiName: z.string().min(1).optional(),
  style: z.string().min(1).optional(),
  /** How fast this voice reads, 1 being its own pace: set so both hosts read the same words at one pace. */
  speed: z.number().min(0.8).max(1.2).optional(),
});

const LanguageConfig = z.object({
  /**
   * Whether episodes may be made in this language at all, by the schedule or by
   * hand. Off unless the file says otherwise: a language is switched on after
   * someone has listened to it and approved it.
   */
  enabled: z.boolean().default(false),
  feedTitle: z.string().min(1),
  feedDescription: z.string().min(1),
  voice: VoiceConfig,
  /**
   * The first host hosts: opens the show, asks the listener's questions, moves
   * between stories and closes. The second explains: brings most facts and
   * answers. The prompts and the roles gate read the jobs from this order.
   */
  hosts: z.tuple([Host, Host]),
});
export type LanguageConfig = z.infer<typeof LanguageConfig>;

export const PodcastConfig = z.object({
  show: z.object({
    targetMinutes: z.number().positive(),
    deepStories: z.number().int().min(0),
    briefStories: z.number().int().min(0),
  }),
  /**
   * The model of the checker chain to ask first for scripts. Small models miss
   * invented asides in dialogue; the rest of the chain stays as the fallback.
   */
  checkerModel: z.string().min(1).optional(),
  /** Thinking level asked of hosted script models. */
  scriptThinking: z.enum(['minimal', 'low', 'medium', 'high']).default('medium'),
  languages: z.object({ en: LanguageConfig, zh: LanguageConfig }),
  budget: z.object({ monthlyCapUsd: z.number().min(0) }),
  /** USD per million billed units, by speech model. A model with no entry is refused. */
  prices: z.record(
    z.string(),
    z.object({ usdPerMillionInput: z.number().min(0), usdPerMillionOutput: z.number().min(0) }),
  ),
  synthesis: z.object({
    maxCharsPerRequest: z.number().int().positive(),
    minSecondsBetweenRequests: z.number().min(0),
    cacheDays: z.number().positive(),
  }),
  audio: z.object({
    segmentGapMs: z.number().int().min(0),
    loudnessLufs: z.number(),
    truePeakDb: z.number(),
    bitrateKbps: z.number().int().positive(),
  }),
});
export type PodcastConfig = z.infer<typeof PodcastConfig>;

/** NEWSROOM_PODCAST_CONFIG points a trial run at another file. */
export function loadPodcastConfig(
  path: string = process.env.NEWSROOM_PODCAST_CONFIG ?? configPath('podcast.json'),
): PodcastConfig {
  return PodcastConfig.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export const PODCAST_CONTENT_DIR = fileURLToPath(new URL('../../../../content/podcast/', import.meta.url));

export interface ShowBible {
  version: string;
  text: string;
}

/** A show bible; its first line is `Version: N`, bumped with every change in meaning. */
export function loadShowBible(language: PodcastLanguage, dir: string = PODCAST_CONTENT_DIR): ShowBible {
  const text = readFileSync(join(dir, `show-bible.${language}.md`), 'utf8');
  const version = /^Version:\s*(\S+)/.exec(text)?.[1];
  if (!version) throw new Error(`show-bible.${language}.md must start with "Version: N"`);
  return { version, text };
}

const Pronunciation = z.union([
  z.string().min(1),
  z.object({ say: z.string().min(1), providers: z.record(z.string(), z.string()).default({}) }),
]);
const Terms = z.record(z.string().min(1), Pronunciation);
const Lexicon = z.object({
  version: z.number().int(),
  ...(Object.fromEntries(PODCAST_LANGUAGES.map((l) => [l, Terms])) as Record<PodcastLanguage, typeof Terms>),
});
export type Lexicon = z.infer<typeof Lexicon>;

export function loadLexicon(dir: string = PODCAST_CONTENT_DIR): Lexicon {
  return Lexicon.parse(JSON.parse(readFileSync(join(dir, 'lexicon.json'), 'utf8')));
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replaces each listed term with its respelling before synthesis, so every
 * provider reads it the same way. Whole terms only, longest first, never inside
 * a voice tag. The stored script and the transcript keep the real spelling.
 */
export function applyLexicon(text: string, lexicon: Lexicon, language: PodcastLanguage, provider: string): string {
  const terms = Object.entries(lexicon[language]).sort(([a], [b]) => b.length - a.length);
  if (terms.length === 0) return text;
  const say = new Map(
    terms.map(([term, p]) => [term, typeof p === 'string' ? p : (p.providers[provider] ?? p.say)] as const),
  );
  const pattern = new RegExp(
    `<[^<>]*>|(?<![A-Za-z0-9])(?:${terms.map(([t]) => escapeRegExp(t)).join('|')})(?![A-Za-z0-9])`,
    'g',
  );
  return text.replace(pattern, (match) => say.get(match) ?? match);
}

// Backfill as reconciliation: compare what should exist (an episode for every
// published edition, in every switched-on language) with what does (episodes
// marked ready), and make only the difference. Safe to run again: a finished
// episode is never in the difference. Pure, apart from the injected maker.
import { type PodcastLanguage, UNITS_PER_MINUTE } from '@newsroom/core';
import type { PodcastConfig } from './config.ts';

export interface MissingEpisode {
  editionDate: string;
  language: PodcastLanguage;
  /** Why the last attempt failed, when there was one. */
  failure?: string;
}

export interface BackfillQuery {
  editions: readonly { date: string; status: string }[];
  episodes: readonly { date: string; language: PodcastLanguage; status: string; reason: string }[];
  languages: readonly PodcastLanguage[];
  /** Inclusive edition dates. */
  from?: string;
  to?: string;
}

/** Missing episodes, oldest edition first, so each show can refer back to the one before. */
export function missingEpisodes({ editions, episodes, languages, from, to }: BackfillQuery): MissingEpisode[] {
  const held = new Map(episodes.map((e) => [`${e.date} ${e.language}`, e] as const));
  return editions
    .filter((e) => e.status === 'published' && (!from || e.date >= from) && (!to || e.date <= to))
    .map((e) => e.date)
    .sort()
    .flatMap((editionDate) =>
      languages.flatMap((language): MissingEpisode[] => {
        const episode = held.get(`${editionDate} ${language}`);
        if (episode?.status === 'ready') return [];
        return [{ editionDate, language, ...(episode?.reason ? { failure: episode.reason } : {}) }];
      }),
    );
}

/** Gemini bills speech by the audio it returns, at about this many tokens a second. */
const AUDIO_TOKENS_PER_SECOND = 25;
/** Billed characters per spoken unit: an English word with its space; a Chinese character, which MiniMax bills double. Estimates. */
const CHARS_PER_UNIT: Record<PodcastLanguage, number> = { en: 6, zh: 2 };

/**
 * About what one episode's speech costs at the configured list price, for a show
 * of the target length. A free-tier key is not charged this. Script writing and
 * checking are not included.
 */
export function speechEstimateUsd(config: PodcastConfig, language: PodcastLanguage): number {
  const model = config.languages[language].voice.model;
  const price = config.prices[model];
  if (!price) throw new Error(`No price is configured for speech model "${model}" (config/podcast.json)`);
  const voice = config.languages[language].voice;
  // Gemini's dialogue voice bills audio tokens; line-by-line providers bill characters of text.
  const billed =
    voice.adapter === 'gemini-dialogue' || voice.adapter === 'fake'
      ? config.show.targetMinutes * 60 * AUDIO_TOKENS_PER_SECOND
      : config.show.targetMinutes * UNITS_PER_MINUTE[language] * CHARS_PER_UNIT[language];
  return (billed * price.usdPerMillionOutput) / 1e6;
}

export interface BackfillOutcome {
  made: MissingEpisode[];
  /** The first episode that failed; nothing after it was started. */
  failed?: { episode: MissingEpisode; reason: string };
  notStarted: MissingEpisode[];
}

/**
 * Makes the episodes one at a time and stops at the first failure: a quota,
 * budget or key problem would fail every later one too, and each attempt may
 * be billed.
 */
export async function runBackfill(
  episodes: readonly MissingEpisode[],
  make: (episode: MissingEpisode) => Promise<void>,
): Promise<BackfillOutcome> {
  const made: MissingEpisode[] = [];
  for (const [index, episode] of episodes.entries()) {
    try {
      await make(episode);
    } catch (err) {
      const cause = err instanceof Error && err.cause instanceof Error ? `: ${err.cause.message}` : '';
      const reason = `${err instanceof Error ? err.message : String(err)}${cause}`;
      return { made, failed: { episode, reason }, notStarted: episodes.slice(index + 1) };
    }
    made.push(episode);
  }
  return { made, notStarted: [] };
}

// What an episode may be made from, and how big the day allows it to be. Pure.
import { sourceMaterialProblems } from './summary.ts';

export interface EpisodeSource {
  name: string;
  url: string;
  title: string;
  excerpt: string;
}

/** One stored story with the text behind it: all a script may state about it. */
export interface EpisodeStory {
  storyId: number;
  headlineEn: string;
  summaryEn: string;
  whyEn: string;
  headlineZh: string;
  summaryZh: string;
  whyZh: string;
  category?: string;
  importance?: number;
  /** The edition the story ran in; set only in a weekly episode's material. */
  editionDate?: string;
  sources: EpisodeSource[];
}

/** A vocabulary card that passed the vocabulary check. */
export interface EpisodeWord {
  storyId: number;
  term: string;
  definitionEn: string;
  glossZh: string;
}

export interface EpisodeMaterial {
  /** The episode's date: the edition's, or the last day of a weekly episode's week. */
  date: string;
  /** The first day of a weekly episode's week; absent for a one-day episode. */
  fromDate?: string;
  /** Every story of the edition, including those too thin to talk about. */
  stories: EpisodeStory[];
  /** Word-of-the-day candidates; empty when no card passed the check. */
  words: EpisodeWord[];
  /** Titles of up to two earlier episodes, for callbacks the database confirms. */
  /** The last ready episodes; `opening` is the first lines of each one's welcome. */
  recentEpisodes: { date: string; title: string; opening?: string }[];
  /** True when no earlier episode in this language exists. */
  firstEpisode: boolean;
}

/**
 * A summary that talks about its own sources instead of the news, beyond what
 * the summary self-check catches: older editions stored "the source only
 * provides a title" as if it were a story.
 */
const NO_CONTENT: readonly RegExp[] = [
  /\b(?:the|this|provided|included) source\b(?![- ]code)/i,
  /\bsource (?:\d|text|only|provides|states|headline)/i,
  /\baccording to the (?:source|excerpt|article title)\b/i,
  /\bno (?:news |story |further )?(?:content|details) (?:is |are )?(?:available|provided)\b/i,
  /\btitle (?:published|on hacker news|only)\b/i,
  /来源(?:称|提供|未|文本|指出|只|仅)|该来源|提供的来源|该摘要|摘要指出|仅(?:提供|包含)(?:了)?标题/,
];

export function describesItsSources(story: EpisodeStory): boolean {
  if (sourceMaterialProblems(story).length > 0) return true;
  const text = [story.headlineEn, story.summaryEn, story.headlineZh, story.summaryZh].join('\n');
  return NO_CONTENT.some((p) => p.test(text));
}

/** Characters of article text behind a story: what a conversation can be built from. */
export function articleChars(story: EpisodeStory): number {
  return story.sources.reduce((sum, s) => sum + s.excerpt.trim().length, 0);
}

/** Facts a story needs before two people can talk about it for a minute without padding. */
export const DEEP_MIN_FACTS = 250;

/** A story's stored facts in Latin-character terms: a Han character says about as much as two and a half. */
export function factSize(story: EpisodeStory): number {
  const excerpts = story.sources.map((s) => s.excerpt.trim()).join('');
  const han = excerpts.match(/\p{Script=Han}/gu)?.length ?? 0;
  return story.summaryEn.length + excerpts.length + Math.round(han * 1.5);
}

/**
 * - `full`: article text and enough facts; may be discussed in depth.
 * - `headline`: little more than a title behind it; a short mention at most.
 * - `none`: nothing to say (a title-only story whose summary describes that).
 */
export type StoryDepth = 'full' | 'headline' | 'none';

export function storyDepth(story: EpisodeStory): StoryDepth {
  const meta = describesItsSources(story);
  if (articleChars(story) === 0) return meta ? 'none' : 'headline';
  // With article text behind it, a badly worded summary can be read around.
  return meta || factSize(story) < DEEP_MIN_FACTS ? 'headline' : 'full';
}

export interface ShowShape {
  deepStories: number;
  briefStories: number;
  targetMinutes: number;
}

/**
 * How big today's show should be. The configured length is a ceiling: each deep
 * story earns time in proportion to the facts behind it, so a thin day makes a
 * shorter show instead of a padded one.
 */
export function showShape(
  stories: readonly EpisodeStory[],
  config: { targetMinutes: number; deepStories: number; briefStories: number },
): ShowShape {
  const full = stories.filter((s) => storyDepth(s) === 'full');
  const speakable = stories.filter((s) => storyDepth(s) !== 'none');
  const deepStories = Math.min(config.deepStories, full.length);
  const briefStories = Math.min(config.briefStories, speakable.length - deepStories);
  const richest = full
    .map(factSize)
    .sort((a, b) => b - a)
    .slice(0, deepStories);
  const deepMinutes = richest.reduce((sum, facts) => sum + Math.min(2.4, 0.8 + facts / 800), 0);
  const minutes = 1.2 + deepMinutes + briefStories * 0.3;
  return {
    deepStories,
    briefStories,
    targetMinutes: Math.round(Math.min(config.targetMinutes, minutes) * 10) / 10,
  };
}

// Step 12 and 13: the published edition's rendering — pure functions only.
// The export activity (apps/worker) feeds these the edition's stories (the
// StorySummary contract plus sources, via RenderedStory) and its ready
// episodes, and uploads the results to R2; the site Worker (apps/site) only
// serves the uploaded bytes. No I/O, no wall clock: the same inputs give the
// same bytes, so re-exports are byte-identical. The page templates, stylesheet
// and browser scripts live in ./site/.
//
// Safety: feed text and model output are untrusted, and a static page has
// no React-style guard, so EVERY interpolated field is HTML-escaped, and a
// source link is emitted only for http:/https: URLs — any other scheme
// (today's canonicalizeUrl passes javascript:/data: through unchanged)
// renders as plain text with no anchor.
import { withNamesRestored } from './names.ts';
import type { RenderedStory } from './render.ts';
import {
  indexEntriesDescending,
  type LatestEdition,
  type PublishedEditionInput,
  type PublishedIndexEntry,
  renderArchivePage,
  renderEditionPage,
  renderIndexPage,
} from './site/page.ts';
import { type StoryCategory, saysNothing } from './summary.ts';

export type { RenderedStory } from './render.ts';
export { SITE_ASSETS, type SiteFile } from './site/assets.ts';
export { dateLabels } from './site/dates.ts';
export { escapeHtml, isSafeLinkUrl } from './site/html.ts';
export type { LatestEdition, PublishedEditionInput, PublishedIndexEntry } from './site/page.ts';
export { PUBLISHED_ROBOTS_TXT, siteStaticFiles } from './site/static.ts';

/**
 * An edition's stories as a reader gets them: empty ones dropped, and those
 * known only by their headline after the rest, each group in its given order.
 */
export function readerStories<T extends RenderedStory>(stories: T[]): T[] {
  // Names are restored here too, for summaries stored before the writer did it.
  const kept = stories.filter((s) => !saysNothing(s)).map((s) => withNamesRestored(s));
  return [...kept.filter((s) => s.basis !== 'headline'), ...kept.filter((s) => s.basis === 'headline')];
}

/** Bump when a field of editions/<date>.json changes meaning; adding fields does not need it. */
export const PUBLISHED_EDITION_SCHEMA_VERSION = 2;

/** The stable JSON shape served at editions/<date>.json, for the pages' readers and a later app. */
export interface PublishedEditionJson {
  schemaVersion: typeof PUBLISHED_EDITION_SCHEMA_VERSION;
  date: string;
  storyCount: number;
  missingSources: string[];
  stories: {
    /** Null only for a story rendered without a database ID. */
    storyId: number | null;
    headlineEn: string;
    summaryEn: string;
    /** Empty when the summary predates it or the sources support no such sentence. */
    whyEn: string;
    headlineZh: string;
    summaryZh: string;
    whyZh: string;
    category: StoryCategory | null;
    importance: number | null;
    basis: 'article' | 'headline' | null;
    vocabulary: { term: string; definitionEn: string; glossZh: string }[];
    sources: { name: string; url: string }[];
  }[];
}

/** Plain-data view of one edition: no rendering, just a stable, deterministic shape. */
export function publishedEditionJson(input: PublishedEditionInput): PublishedEditionJson {
  return {
    schemaVersion: PUBLISHED_EDITION_SCHEMA_VERSION,
    date: input.date,
    storyCount: input.stories.length,
    missingSources: [...input.missingSources],
    stories: input.stories.map((s: RenderedStory) => ({
      storyId: s.storyId ?? null,
      headlineEn: s.headlineEn,
      summaryEn: s.summaryEn,
      whyEn: s.whyEn ?? '',
      headlineZh: s.headlineZh,
      summaryZh: s.summaryZh,
      whyZh: s.whyZh ?? '',
      category: s.category ?? null,
      importance: s.importance ?? null,
      basis: s.basis ?? null,
      vocabulary: s.vocabulary.map((v) => ({ term: v.term, definitionEn: v.definitionEn, glossZh: v.glossZh })),
      sources: s.sources.map((src) => ({ name: src.name, url: src.url })),
    })),
  };
}

export function renderPublishedEditionJson(input: PublishedEditionInput): string {
  return `${JSON.stringify(publishedEditionJson(input), null, 2)}\n`;
}

/** One edition's published page: complete without JavaScript, in both languages. */
export function renderPublishedEditionHtml(input: PublishedEditionInput): string {
  return renderEditionPage(input);
}

export function renderPublishedIndexJson(entries: PublishedIndexEntry[]): string {
  const editions = indexEntriesDescending(entries).map((e) => ({
    date: e.date,
    storyCount: e.storyCount,
    missingSources: [...e.missingSources],
    leadHeadlineEn: e.leadHeadlineEn ?? '',
    leadHeadlineZh: e.leadHeadlineZh ?? '',
  }));
  return `${JSON.stringify({ editions }, null, 2)}\n`;
}

/** The front page: the daily feed, opening on the newest edition. */
export function renderPublishedIndexHtml(entries: PublishedIndexEntry[], latest?: LatestEdition): string {
  return renderIndexPage(entries, latest);
}

/** The archive page: every published edition by month, newest first. */
export function renderPublishedArchiveHtml(entries: PublishedIndexEntry[]): string {
  return renderArchivePage(entries);
}

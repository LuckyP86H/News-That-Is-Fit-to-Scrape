import { sql } from 'drizzle-orm';
import { integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { EpisodeMeta, EpisodeScript } from '../episode.ts';
import { STORY_CATEGORIES } from '../summary.ts';

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const sources = sqliteTable('sources', {
  id: text().primaryKey(),
  name: text().notNull(),
  feedUrl: text().notNull(),
  language: text({ enum: ['en', 'zh'] }).notNull(),
  active: integer({ mode: 'boolean' }).notNull().default(true),
  etag: text(),
  lastModified: text(),
  lastFetchedAt: text(),
});

export const articles = sqliteTable('articles', {
  id: integer().primaryKey({ autoIncrement: true }),
  sourceId: text()
    .notNull()
    .references(() => sources.id),
  canonicalUrl: text().notNull().unique(),
  title: text().notNull(),
  excerpt: text().notNull().default(''),
  publishedAt: text(),
  firstSeenAt: text().notNull().default(now),
});

export const stories = sqliteTable('stories', {
  id: integer().primaryKey({ autoIncrement: true }),
  editionDate: text().notNull(),
  headline: text().notNull(),
  createdAt: text().notNull().default(now),
});

export const storyArticles = sqliteTable(
  'story_articles',
  {
    storyId: integer()
      .notNull()
      .references(() => stories.id),
    // An article belongs to at most one story.
    articleId: integer()
      .notNull()
      .unique()
      .references(() => articles.id),
  },
  (t) => [primaryKey({ columns: [t.storyId, t.articleId] })],
);

export const summaries = sqliteTable(
  'summaries',
  {
    storyId: integer()
      .notNull()
      .references(() => stories.id),
    promptVersion: text().notNull(),
    headlineEn: text().notNull(),
    summaryEn: text().notNull(),
    headlineZh: text().notNull(),
    summaryZh: text().notNull(),
    /** Prompt v3 fields; empty or null on older summaries. */
    whyEn: text().notNull().default(''),
    whyZh: text().notNull().default(''),
    category: text({ enum: STORY_CATEGORIES }),
    importance: integer(),
    /** Key-vocabulary list (plan Section 7.1), stored as JSON: [{ term, definitionEn, glossZh }]. */
    vocabulary: text({ mode: 'json' })
      .$type<{ term: string; definitionEn: string; glossZh: string }[]>()
      .notNull()
      .default([]),
    model: text().notNull(),
    createdAt: text().notNull().default(now),
    /**
     * Where this summary's cards stand with the vocabulary check, so that "no
     * verdict rows" is never ambiguous. 'legacy': stored before the check
     * existed (set by migration 0004), shown as stored. 'pending': not checked
     * yet, no card shown. 'checked': verdict rows exist, only passed cards shown.
     */
    vocabularyState: text({ enum: ['legacy', 'pending', 'checked'] })
      .notNull()
      .default('pending'),
  },
  // One summary per (story, prompt version): the idempotency key for summarizeStory.
  (t) => [primaryKey({ columns: [t.storyId, t.promptVersion] })],
);

/**
 * The per-card verdict of the vocabulary self-check (design Section 9, P1). The
 * card text is copied here so a verdict stays readable and queryable on its own.
 * Rows are replaced whenever their summary is regenerated or discarded.
 */
export const vocabularyVerdicts = sqliteTable(
  'vocabulary_verdicts',
  {
    storyId: integer()
      .notNull()
      .references(() => stories.id),
    promptVersion: text().notNull(),
    /** The card's index in the summary's vocabulary list, from 0. */
    position: integer().notNull(),
    term: text().notNull(),
    definitionEn: text().notNull(),
    glossZh: text().notNull(),
    status: text({ enum: ['passed', 'failed', 'unchecked'] }).notNull(),
    reason: text().notNull().default(''),
    /** Who decided: the deterministic rules or the model. Null while unchecked. */
    checker: text({ enum: ['rule', 'model'] }),
    model: text(),
    checkedAt: text().notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.storyId, t.promptVersion, t.position] })],
);

export const editions = sqliteTable('editions', {
  date: text().primaryKey(),
  status: text({ enum: ['draft', 'published', 'rejected'] }).notNull(),
  missingSources: text({ mode: 'json' }).$type<string[]>().notNull().default([]),
  storyCount: integer().notNull().default(0),
  publishedAt: text(),
  /** Why the edition was rejected (the reject update's reason); null unless status is 'rejected'. */
  rejectionReason: text(),
  updatedAt: text().notNull().default(now),
});

/**
 * Step 10 (verdicts redesign): the recorded relevance verdict of one Hacker
 * News candidate, keyed by canonical URL. The check writes a row for every
 * verdict and deletes nothing: a 'no'/'ambiguous' row is what stops a
 * rejected item being re-checked on every later edition, and clustering —
 * not the check — decides what a verdict means (only HN-owned articles with
 * a 'yes' row may be grouped; first-party articles are never gated by it).
 */
export const hnVerdicts = sqliteTable('hn_verdicts', {
  canonicalUrl: text().primaryKey(),
  verdict: text({ enum: ['yes', 'no', 'ambiguous'] }).notNull(),
  checkedAt: text().notNull().default(now),
});

export const llmCalls = sqliteTable('llm_calls', {
  id: integer().primaryKey({ autoIncrement: true }),
  storyId: integer().references(() => stories.id),
  purpose: text().notNull(),
  model: text().notNull(),
  inputTokens: integer(),
  outputTokens: integer(),
  ms: integer().notNull(),
  ok: integer({ mode: 'boolean' }).notNull(),
  workflowId: text(),
  createdAt: text().notNull().default(now),
});

/**
 * One podcast script per (date, language, script version). A rewrite after a
 * failed check replaces the row; `problems` keeps the last check's findings.
 */
export const episodeScripts = sqliteTable(
  'episode_scripts',
  {
    date: text().notNull(),
    language: text({ enum: ['en', 'zh'] }).notNull(),
    scriptVersion: text().notNull(),
    script: text({ mode: 'json' }).$type<EpisodeScript>().notNull(),
    verdict: text({ enum: ['unchecked', 'passed', 'failed'] })
      .notNull()
      .default('unchecked'),
    problems: text({ mode: 'json' }).$type<string[]>().notNull().default([]),
    model: text().notNull(),
    createdAt: text().notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.date, t.language, t.scriptVersion] })],
);

/** The finished (or failed) episode of one date and language. Pages show only 'ready' rows. */
export const episodes = sqliteTable(
  'episodes',
  {
    date: text().notNull(),
    language: text({ enum: ['en', 'zh'] }).notNull(),
    status: text({ enum: ['ready', 'failed'] }).notNull(),
    /** Why there is no episode; empty when ready. */
    reason: text().notNull().default(''),
    meta: text({ mode: 'json' }).$type<EpisodeMeta>(),
    adapter: text(),
    model: text(),
    costUsd: real().notNull().default(0),
    updatedAt: text().notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.date, t.language] })],
);

/** One speech-provider request, for the monthly budget cap (design Section 5.4). */
export const ttsCalls = sqliteTable('tts_calls', {
  id: integer().primaryKey({ autoIncrement: true }),
  date: text().notNull(),
  language: text({ enum: ['en', 'zh'] }).notNull(),
  provider: text().notNull(),
  model: text().notNull(),
  unit: text().notNull(),
  amount: real().notNull(),
  costUsd: real().notNull(),
  ms: integer().notNull(),
  ok: integer({ mode: 'boolean' }).notNull(),
  createdAt: text().notNull().default(now),
});

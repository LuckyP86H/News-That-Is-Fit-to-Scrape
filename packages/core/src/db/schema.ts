import { sql } from 'drizzle-orm';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
    /** Editorial topic bucket for scannable hierarchy (default 'industry' for pre-v3 rows). */
    category: text({ enum: ['models', 'agents', 'chips', 'open-source', 'industry', 'research', 'policy'] })
      .notNull()
      .default('industry'),
    /** Editorial weight: lead (top stories), notable, or brief (quick scan). */
    significance: text({ enum: ['lead', 'notable', 'brief'] })
      .notNull()
      .default('notable'),
    /** Optional 1-line grounded 'why it matters' dek in English; empty when source is too thin. */
    whyItMattersEn: text().notNull().default(''),
    /** Optional 1-line grounded 'why it matters' dek in Chinese; empty when source is too thin. */
    whyItMattersZh: text().notNull().default(''),
    /** Verified key-vocabulary list (only passed items remain after checkSummary): [{ term, definitionEn, glossZh }]. */
    vocabulary: text({ mode: 'json' })
      .$type<{ term: string; definitionEn: string; glossZh: string }[]>()
      .notNull()
      .default([]),
    /**
     * Durable per-card audit record from checkSummary (P1): stores both passed and
     * dropped cards with their reasons so Word-of-the-Day and operator audits can
     * query verified items directly.
     */
    vocabularyVerdicts: text({ mode: 'json' })
      .$type<{ term: string; definitionEn: string; glossZh: string; passed: boolean; reason?: string }[]>()
      .notNull()
      .default([]),
    model: text().notNull(),
    createdAt: text().notNull().default(now),
  },
  // One summary per (story, prompt version): the idempotency key for summarizeStory.
  (t) => [primaryKey({ columns: [t.storyId, t.promptVersion] })],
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
 * Phase 3: every podcast script version written for an edition date and
 * language, with the checker's verdict. Versions only grow (a rewrite or a
 * console "Regenerate" adds a row), so the audit trail of what was said and
 * why a script was refused is never overwritten.
 */
export const episodeScripts = sqliteTable(
  'episode_scripts',
  {
    editionDate: text().notNull(),
    language: text({ enum: ['en', 'zh'] }).notNull(),
    version: integer().notNull(),
    /** Show bible / prompt version (PODCAST_SCRIPT_VERSION) the script was written with. */
    scriptVersion: text().notNull(),
    /** The full EpisodeScript JSON. */
    script: text({ mode: 'json' }).$type<unknown>().notNull(),
    verdict: text({ enum: ['pending', 'passed', 'failed'] })
      .notNull()
      .default('pending'),
    /** ScriptProblem[] from the deterministic guards and the model check. */
    problems: text({ mode: 'json' }).$type<{ code: string; message: string }[]>().notNull().default([]),
    model: text().notNull(),
    createdAt: text().notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.editionDate, t.language, t.version] })],
);

/** Phase 3: one published (or failed) episode per edition date and language — the console's Podcast panel reads this. */
export const episodes = sqliteTable(
  'episodes',
  {
    editionDate: text().notNull(),
    language: text({ enum: ['en', 'zh'] }).notNull(),
    status: text({ enum: ['generating', 'ready', 'failed'] }).notNull(),
    /** Script version the audio was synthesized from. */
    scriptVersion: integer(),
    failure: text(),
    problems: text({ mode: 'json' }).$type<{ code: string; message: string }[]>().notNull().default([]),
    durationSec: integer(),
    bytes: integer(),
    audioKey: text(),
    adapter: text(),
    model: text(),
    voices: text({ mode: 'json' }).$type<Record<string, string>>().notNull().default({}),
    /** Total synthesis cost of this episode in millionths of a US dollar. */
    costMicroUsd: integer().notNull().default(0),
    workflowId: text(),
    updatedAt: text().notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.editionDate, t.language] })],
);

/**
 * Phase 3: one row per text-to-speech provider call. The budget guard sums
 * `costMicroUsd` for the current month before every paid call; free-tier
 * calls are recorded at 0 so usage stays visible.
 */
export const ttsCalls = sqliteTable('tts_calls', {
  id: integer().primaryKey({ autoIncrement: true }),
  editionDate: text().notNull(),
  language: text({ enum: ['en', 'zh'] }).notNull(),
  segmentId: text().notNull(),
  provider: text().notNull(),
  model: text().notNull(),
  unit: text({ enum: ['characters', 'utf8-bytes', 'audio-tokens', 'seconds'] }).notNull(),
  amount: integer().notNull(),
  /** Cost in millionths of a US dollar (integer, so monthly sums are exact). */
  costMicroUsd: integer().notNull().default(0),
  cached: integer({ mode: 'boolean' }).notNull().default(false),
  ok: integer({ mode: 'boolean' }).notNull(),
  ms: integer().notNull(),
  workflowId: text(),
  createdAt: text().notNull().default(now),
});

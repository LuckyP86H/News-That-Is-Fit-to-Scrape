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

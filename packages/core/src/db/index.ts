// Database access for activities and the console. Node-only: never import this from workflow code.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { EpisodeMeta } from '../episode.ts';
import type { RenderedStory } from '../render.ts';
import { PROMPT_VERSION, saysNothing } from '../summary.ts';
import { isSameCard } from '../vocabulary.ts';
import * as schema from './schema.ts';

export * as schema from './schema.ts';
export * from './status.ts';
export type Db = ReturnType<typeof openDb>;
type VocabularyState = typeof schema.summaries.$inferSelect.vocabularyState;

/**
 * The workspace root, found by walking up from the process working directory to
 * `pnpm-workspace.yaml`. Paths are resolved from here — not from `import.meta.url` —
 * because Next.js's bundler treats `new URL('./relative', import.meta.url)` in this
 * module as a build-time asset and fails on directories, and a bundled module's URL
 * would not point at the source tree anyway. Every entry point (worker, tests,
 * console) runs with its working directory inside the workspace, so the walk works
 * for all of them. `NEWSROOM_DATA_DIR` overrides the data directory outright.
 */
function findWorkspaceRoot(): string {
  let dir = process.cwd();
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
  return dir;
}

const WORKSPACE_ROOT = findWorkspaceRoot();

/** Repo-root .data/ directory (gitignored): SQLite file, generated editions, logs. */
export const DATA_DIR = process.env.NEWSROOM_DATA_DIR
  ? `${process.env.NEWSROOM_DATA_DIR}/`
  : `${join(WORKSPACE_ROOT, '.data')}/`;
export const DEFAULT_DB_PATH = process.env.NEWSROOM_DB ?? `${DATA_DIR}newsroom.db`;
const MIGRATIONS = join(WORKSPACE_ROOT, 'packages', 'core', 'drizzle');

/** Opens (and migrates) the newsroom database. Use ':memory:' in tests. */
export function openDb(path: string = DEFAULT_DB_PATH) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL'); // the worker writes while the console reads
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle({ client: sqlite, schema });
  migrate(db, { migrationsFolder: MIGRATIONS });
  return db;
}

/**
 * Opens an existing database for reading only: no migration, no journal-mode
 * change, and SQLite refuses any write. For views such as `pnpm status` and the
 * morning check, which must never change the live database. Throws when the
 * file does not exist.
 */
export function openDbReadOnly(path: string = DEFAULT_DB_PATH): Db {
  const sqlite = new Database(path, { readonly: true, fileMustExist: true });
  return drizzle({ client: sqlite, schema });
}

/**
 * The cards of one summary that may be shown. A 'legacy' summary predates the
 * vocabulary check and shows its cards as stored, so past editions render
 * unchanged. A 'pending' one shows none: the check has not recorded anything,
 * whatever the reason. A 'checked' one shows a card only when the verdict at
 * its position passed that same term, definition and gloss.
 */
function publishableVocabulary(
  db: Db,
  { storyId, promptVersion, state }: { storyId: number; promptVersion: string; state: VocabularyState },
  cards: RenderedStory['vocabulary'],
): RenderedStory['vocabulary'] {
  if (state === 'legacy') return cards;
  if (state === 'pending') return [];
  const verdicts = db
    .select()
    .from(schema.vocabularyVerdicts)
    .where(
      and(eq(schema.vocabularyVerdicts.storyId, storyId), eq(schema.vocabularyVerdicts.promptVersion, promptVersion)),
    )
    .all();
  return cards.filter((card, position) =>
    verdicts.some((v) => v.position === position && v.status === 'passed' && isSameCard(v, card)),
  );
}

/** Prompt versions newest first: the summary shown for a story is the first one it has. */
const VERSION_PREFERENCE = [PROMPT_VERSION, 'v5', 'v4', 'v2'];

export type SummaryRow = typeof schema.summaries.$inferSelect;

/**
 * The summary to show for each story of an edition, keyed by story ID: the
 * newest prompt version stored for it. Reading only the current version would
 * blank every edition published before a prompt change.
 */
export function editionSummaries(db: Db, editionDate: string): Map<number, SummaryRow> {
  const rows = db
    .select({ summary: schema.summaries })
    .from(schema.stories)
    .innerJoin(schema.summaries, eq(schema.summaries.storyId, schema.stories.id))
    .where(eq(schema.stories.editionDate, editionDate))
    .orderBy(asc(schema.stories.id))
    .all();
  const rank = (version: string) => {
    const i = VERSION_PREFERENCE.indexOf(version);
    return i === -1 ? VERSION_PREFERENCE.length : i;
  };
  const chosen = new Map<number, SummaryRow>();
  for (const { summary } of rows) {
    const held = chosen.get(summary.storyId);
    if (!held || rank(summary.promptVersion) < rank(held.promptVersion)) chosen.set(summary.storyId, summary);
  }
  return chosen;
}

/**
 * The stories of one edition that have a summary, with their sources — the read
 * the renderers, the export and the console need. Stories without a summary are
 * left out (a failed summary is not fatal). Most important first; stories of
 * equal or unknown importance keep their story-ID order.
 */
export function getEditionStories(db: Db, editionDate: string): RenderedStory[] {
  const summaries = [...editionSummaries(db, editionDate).values()].sort(
    (a, b) => (b.importance ?? 0) - (a.importance ?? 0) || a.storyId - b.storyId,
  );
  return summaries.map((s) => {
    const articles = db
      .select({
        name: schema.sources.name,
        url: schema.articles.canonicalUrl,
        excerpt: schema.articles.excerpt,
      })
      .from(schema.storyArticles)
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
      .where(eq(schema.storyArticles.storyId, s.storyId))
      // Article-id order is the insertion order the renderer has always
      // shown; making it explicit guarantees the published export's
      // byte-identical re-renders instead of relying on SQLite's
      // de-facto row order for the join.
      .orderBy(asc(schema.storyArticles.articleId))
      .all();
    return {
      storyId: s.storyId,
      headlineEn: s.headlineEn,
      summaryEn: s.summaryEn,
      whyEn: s.whyEn,
      headlineZh: s.headlineZh,
      summaryZh: s.summaryZh,
      whyZh: s.whyZh,
      ...(s.category ? { category: s.category } : {}),
      ...(s.importance ? { importance: s.importance } : {}),
      basis: articles.some((a) => a.excerpt.trim() !== '') ? ('article' as const) : ('headline' as const),
      vocabulary: publishableVocabulary(
        db,
        { storyId: s.storyId, promptVersion: s.promptVersion, state: s.vocabularyState },
        s.vocabulary,
      ),
      sources: articles.map(({ name, url }) => ({ name, url })),
    };
  });
}

/**
 * The ready episodes of one edition, by language. Exact-date episodes win; when
 * a weekly episode ends on a weekend day with no edition of its own (e.g. a
 * Saturday show over Mon–Fri news), it attaches to the week's latest published
 * edition so both that page and the home page show its Listen card.
 */
export function getReadyEpisodes(db: Db, editionDate: string): Partial<Record<'en' | 'zh', EpisodeMeta>> {
  const result: Partial<Record<'en' | 'zh', EpisodeMeta>> = {};
  for (const row of db.select().from(schema.episodes).where(eq(schema.episodes.date, editionDate)).all()) {
    if (row.status === 'ready' && row.meta) result[row.language] = row.meta;
  }
  const weeklyCandidates = db
    .select()
    .from(schema.episodes)
    .where(and(eq(schema.episodes.status, 'ready'), gte(schema.episodes.date, editionDate)))
    .orderBy(desc(schema.episodes.date))
    .all();
  for (const row of weeklyCandidates) {
    if (result[row.language] || !row.meta?.fromDate) continue;
    const { fromDate, date: toDate } = row.meta;
    if (fromDate > editionDate || editionDate > toDate) continue;
    if (weeklyEpisodePage(db, fromDate, toDate) === editionDate) result[row.language] = row.meta;
  }
  return result;
}

/**
 * Whether a reader sees any story in this edition. exportEdition refuses an
 * edition without one (2026-12-15/17/18 went live saying "No stories today").
 */
export function hasReaderStory(db: Db, editionDate: string): boolean {
  return getEditionStories(db, editionDate).some((s) => !saysNothing(s));
}

/**
 * The page a weekly episode's Listen card goes on: the latest published edition
 * of its week that a reader sees a story in. An empty edition (2026-12-18, a
 * Friday) is skipped, since exportEdition would refuse to re-export it.
 */
export function weeklyEpisodePage(db: Db, fromDate: string, toDate: string): string | undefined {
  return db
    .select({ date: schema.editions.date })
    .from(schema.editions)
    .where(
      and(
        eq(schema.editions.status, 'published'),
        gte(schema.editions.date, fromDate),
        lte(schema.editions.date, toDate),
      ),
    )
    .orderBy(desc(schema.editions.date))
    .all()
    .map((e) => e.date)
    .find((date) => hasReaderStory(db, date));
}

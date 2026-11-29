// Database access for activities and the console. Node-only: never import this from workflow code.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { asc, desc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { RenderedStory } from '../render.ts';
import { PROMPT_VERSION } from '../summary.ts';
import * as schema from './schema.ts';

export * as schema from './schema.ts';
export type Db = ReturnType<typeof openDb>;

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
 * Selects one summary row per summarized story of `editionDate`, ordered by
 * ascending `storyId`: prefers `PROMPT_VERSION` when present, otherwise falls
 * back to the most recently created summary (`createdAt` desc, `promptVersion`
 * desc) so historical editions stored under older prompt versions remain readable.
 */
function selectEditionSummaries(db: Db, editionDate: string) {
  const rows = db
    .select({
      storyId: schema.stories.id,
      promptVersion: schema.summaries.promptVersion,
      headlineEn: schema.summaries.headlineEn,
      summaryEn: schema.summaries.summaryEn,
      headlineZh: schema.summaries.headlineZh,
      summaryZh: schema.summaries.summaryZh,
      category: schema.summaries.category,
      significance: schema.summaries.significance,
      whyItMattersEn: schema.summaries.whyItMattersEn,
      whyItMattersZh: schema.summaries.whyItMattersZh,
      vocabulary: schema.summaries.vocabulary,
      vocabularyVerdicts: schema.summaries.vocabularyVerdicts,
    })
    .from(schema.stories)
    .innerJoin(schema.summaries, eq(schema.summaries.storyId, schema.stories.id))
    .where(eq(schema.stories.editionDate, editionDate))
    .orderBy(asc(schema.stories.id), desc(schema.summaries.createdAt), desc(schema.summaries.promptVersion))
    .all();

  const byStory = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    const existing = byStory.get(row.storyId);
    if (!existing || (existing.promptVersion !== PROMPT_VERSION && row.promptVersion === PROMPT_VERSION)) {
      byStory.set(row.storyId, row);
    }
  }
  return [...byStory.values()];
}

/**
 * The stories of one edition that have a summary (preferring `PROMPT_VERSION`,
 * falling back to the latest stored summary row for older editions), with their
 * sources — the read the edition renderer and the console both need. Stories
 * without a summary are left out (a failed summary is not fatal).
 */
export function getEditionStories(db: Db, editionDate: string): RenderedStory[] {
  const rows = selectEditionSummaries(db, editionDate);
  const stories = rows.map((row) => ({
    storyId: row.storyId,
    headlineEn: row.headlineEn,
    summaryEn: row.summaryEn,
    headlineZh: row.headlineZh,
    summaryZh: row.summaryZh,
    category: row.category,
    significance: row.significance,
    whyItMattersEn: row.whyItMattersEn,
    whyItMattersZh: row.whyItMattersZh,
    vocabulary: row.vocabulary,
    sources: db
      .select({ name: schema.sources.name, url: schema.articles.canonicalUrl })
      .from(schema.storyArticles)
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
      .where(eq(schema.storyArticles.storyId, row.storyId))
      // Article-id order is the insertion order the renderer has always
      // shown; making it explicit guarantees the published export's
      // byte-identical re-renders instead of relying on SQLite's
      // de-facto row order for the join.
      .orderBy(asc(schema.storyArticles.articleId))
      .all(),
  }));
  return stories;
}

export interface VerifiedVocabularyItem {
  storyId: number;
  headlineEn: string;
  term: string;
  definitionEn: string;
  glossZh: string;
}

/**
 * Verified vocabulary cards across one edition's selected story summaries, for
 * Word-of-the-Day selection and operator audits. When `vocabularyVerdicts` is
 * populated (P1+), only items with `passed === true` are returned; legacy pre-P1
 * rows (`vocabularyVerdicts.length === 0`) fall back to `summary.vocabulary`.
 */
export function getVerifiedVocabularyForEdition(db: Db, editionDate: string): VerifiedVocabularyItem[] {
  const rows = selectEditionSummaries(db, editionDate);
  const items: VerifiedVocabularyItem[] = [];
  for (const row of rows) {
    const verified =
      row.vocabularyVerdicts.length > 0 ? row.vocabularyVerdicts.filter((v) => v.passed) : row.vocabulary;
    for (const v of verified) {
      items.push({
        storyId: row.storyId,
        headlineEn: row.headlineEn,
        term: v.term,
        definitionEn: v.definitionEn,
        glossZh: v.glossZh,
      });
    }
  }
  return items;
}

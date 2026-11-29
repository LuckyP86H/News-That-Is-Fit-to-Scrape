// Database access for activities and the console. Node-only: never import this from workflow code.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { and, asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { RenderedStory } from '../render.ts';
import { PROMPT_VERSION } from '../summary.ts';
import { isSameCard } from '../vocabulary.ts';
import * as schema from './schema.ts';

export * as schema from './schema.ts';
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

/**
 * The stories of one edition that have a summary at the current prompt version,
 * with their sources — the read the edition renderer and the console both need.
 * Stories without a summary are left out (a failed summary is not fatal).
 */
export function getEditionStories(db: Db, editionDate: string): RenderedStory[] {
  const rows = db
    .select({
      storyId: schema.stories.id,
      headlineEn: schema.summaries.headlineEn,
      summaryEn: schema.summaries.summaryEn,
      headlineZh: schema.summaries.headlineZh,
      summaryZh: schema.summaries.summaryZh,
      vocabulary: schema.summaries.vocabulary,
      vocabularyState: schema.summaries.vocabularyState,
    })
    .from(schema.stories)
    .innerJoin(
      schema.summaries,
      and(eq(schema.summaries.storyId, schema.stories.id), eq(schema.summaries.promptVersion, PROMPT_VERSION)),
    )
    .where(eq(schema.stories.editionDate, editionDate))
    .orderBy(asc(schema.stories.id))
    .all();
  return rows.map(({ storyId, vocabulary, vocabularyState, ...summary }) => ({
    ...summary,
    vocabulary: publishableVocabulary(
      db,
      { storyId, promptVersion: PROMPT_VERSION, state: vocabularyState },
      vocabulary,
    ),
    sources: db
      .select({ name: schema.sources.name, url: schema.articles.canonicalUrl })
      .from(schema.storyArticles)
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
      .where(eq(schema.storyArticles.storyId, storyId))
      // Article-id order is the insertion order the renderer has always
      // shown; making it explicit guarantees the published export's
      // byte-identical re-renders instead of relying on SQLite's
      // de-facto row order for the join.
      .orderBy(asc(schema.storyArticles.articleId))
      .all(),
  }));
}

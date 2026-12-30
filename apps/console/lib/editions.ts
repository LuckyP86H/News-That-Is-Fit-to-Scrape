// SQLite reads for the console (server-side only). The worker writes while the
// console reads; the database is in WAL mode for exactly this (see @newsroom/core/db).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DroppedStory, RenderedStory } from '@newsroom/core';
import { DATA_DIR, type Db, getEditionStories, openDb, schema, stillDropped } from '@newsroom/core/db';
import { desc, eq } from 'drizzle-orm';

// One connection per server process (also survives dev-server module reloads).
const globalForDb = globalThis as typeof globalThis & { newsroomDb?: Db };
function db(): Db {
  globalForDb.newsroomDb ??= openDb();
  return globalForDb.newsroomDb;
}

/**
 * The edition's time zone: the same rule `pnpm status`, `edition:report` and the
 * worker's resolveEditionDate use. The panel gets it as a prop, since a client
 * component cannot read the server's environment.
 */
export function editionTimeZone(): string {
  return process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto';
}

/** Today's date in the edition time zone — the same rule the worker's resolveEditionDate uses. */
export function todayEditionDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: editionTimeZone() }).format(new Date());
}

export type EditionRow = typeof schema.editions.$inferSelect;

export function getEditionRow(date: string): EditionRow | undefined {
  return db().select().from(schema.editions).where(eq(schema.editions.date, date)).get();
}

/**
 * A run's dropped stories minus any `story:backfill` has since added back
 * (it has a summary now): the panel must not keep listing it as dropped
 * while the edition below shows it. Same filter `pnpm status` applies.
 */
export function stillDroppedStories(dropped: readonly DroppedStory[]): DroppedStory[] {
  return stillDropped(db(), dropped);
}

export function listEditionRows(limit = 14): EditionRow[] {
  return db().select().from(schema.editions).orderBy(desc(schema.editions.date)).limit(limit).all();
}

export interface EditionView {
  row: EditionRow;
  stories: RenderedStory[];
}

/** One edition as the reader page shows it: its row plus its summarized stories. */
export function getEditionView(date: string): EditionView | undefined {
  const row = getEditionRow(date);
  if (!row) return undefined;
  return { row, stories: getEditionStories(db(), date) };
}

export interface EditionStoryRef {
  storyId: number;
  headlineEn: string;
}

/**
 * The edition's summarized stories with their story IDs, in the same order
 * `getEditionStories` returns them (Step 10: the reader page's Deep dive
 * button needs the ID to start `deepDiveWorkflow` for that story).
 */
export function listEditionStoryRefs(date: string): EditionStoryRef[] {
  return getEditionStories(db(), date).flatMap((s) =>
    s.storyId === undefined ? [] : [{ storyId: s.storyId, headlineEn: s.headlineEn }],
  );
}

/** A finished deep dive's stored briefing (Step 10), or null when none exists for the story. */
export function readDeepDive(storyId: number): string | null {
  const path = join(DATA_DIR, 'deep-dives', `story-${storyId}.md`);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

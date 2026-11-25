// SQLite reads for the console (server-side only). The worker writes while the
// console reads; the database is in WAL mode for exactly this (see @newsroom/core/db).
import type { RenderedStory } from '@newsroom/core';
import { type Db, getEditionStories, openDb, schema } from '@newsroom/core/db';
import { desc, eq } from 'drizzle-orm';

// One connection per server process (also survives dev-server module reloads).
const globalForDb = globalThis as typeof globalThis & { newsroomDb?: Db };
function db(): Db {
  globalForDb.newsroomDb ??= openDb();
  return globalForDb.newsroomDb;
}

/** Today's date in the edition time zone — the same rule the worker's resolveEditionDate uses. */
export function todayEditionDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto',
  }).format(new Date());
}

export type EditionRow = typeof schema.editions.$inferSelect;

export function getEditionRow(date: string): EditionRow | undefined {
  return db().select().from(schema.editions).where(eq(schema.editions.date, date)).get();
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

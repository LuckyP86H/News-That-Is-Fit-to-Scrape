// SQLite reads for the console (server-side only). The worker writes while the
// console reads; the database is in WAL mode for exactly this (see @newsroom/core/db).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROMPT_VERSION, type RenderedStory } from '@newsroom/core';
import { DATA_DIR, type Db, getEditionStories, openDb, schema } from '@newsroom/core/db';
import { asc, desc, eq } from 'drizzle-orm';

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

export interface EditionStoryRef {
  storyId: number;
  headlineEn: string;
}

/**
 * The edition's summarized stories with their story IDs, in the same order
 * `getEditionStories` returns them (Step 10: the reader page's Deep dive
 * button needs the ID to start `deepDiveWorkflow` for that story). Uses the
 * same prompt-version fallback rule as `getEditionStories` so historical
 * editions stay 1:1 across prompt version bumps.
 */
export function listEditionStoryRefs(date: string): EditionStoryRef[] {
  const rows = db()
    .select({
      storyId: schema.stories.id,
      promptVersion: schema.summaries.promptVersion,
      headlineEn: schema.summaries.headlineEn,
    })
    .from(schema.stories)
    .innerJoin(schema.summaries, eq(schema.summaries.storyId, schema.stories.id))
    .where(eq(schema.stories.editionDate, date))
    .orderBy(asc(schema.stories.id), desc(schema.summaries.createdAt), desc(schema.summaries.promptVersion))
    .all();

  const byStory = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    const existing = byStory.get(row.storyId);
    if (!existing || (existing.promptVersion !== PROMPT_VERSION && row.promptVersion === PROMPT_VERSION)) {
      byStory.set(row.storyId, row);
    }
  }
  return [...byStory.values()].map(({ storyId, headlineEn }) => ({ storyId, headlineEn }));
}

/** A finished deep dive's stored briefing (Step 10), or null when none exists for the story. */
export function readDeepDive(storyId: number): string | null {
  const path = join(DATA_DIR, 'deep-dives', `story-${storyId}.md`);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

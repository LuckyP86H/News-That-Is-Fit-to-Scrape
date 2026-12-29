// Backfill one dropped story into its edition (`pnpm story:backfill <storyId>`;
// the CLI is story-backfill.ts). 2026-12-29 story-520: the fact check dropped
// a story from an edition that then published, and nothing could add it back.
//
// The story runs again through the same storyWorkflow (summary, fact check,
// one rewrite), so a summary that is still wrong is dropped again and nothing
// changes. Only a summary that passes reaches the edition: for a published
// edition the local files and count are refreshed and the web export runs,
// which rebuilds every page from the database. For an edition not yet
// published, its own run renders the story when it gets there.
import { PROMPT_VERSION, storyDropCause } from '@newsroom/core';
import { type Db, schema } from '@newsroom/core/db';
import { and, eq } from 'drizzle-orm';

export interface BackfillStoryDeps {
  db: Db;
  /** Runs storyWorkflow for the story to completion; rejects with the run's failure. */
  runStory: (storyId: number) => Promise<void>;
  refreshPublishedEdition: (input: { editionDate: string }) => Promise<{ storyCount: number }>;
  exportEdition: (input: { editionDate: string }) => Promise<{ keys: string[] }>;
}

export type BackfillStoryOutcome =
  /** Nothing was run or changed. */
  | { kind: 'refused'; reason: string }
  /** The story ran and was dropped again; nothing changed. */
  | { kind: 'dropped'; editionDate: string; cause: string }
  /** The summary passed; the edition is not published yet, so its own run will render it. */
  | { kind: 'summarized'; editionDate: string }
  /** The summary passed and the published edition was refreshed and exported. */
  | { kind: 'republished'; editionDate: string; storyCount: number; keys: string[] }
  /** The summary passed and the local edition was refreshed, but the web export failed. */
  | { kind: 'export-failed'; editionDate: string; storyCount: number; cause: string };

function hasSummary(db: Db, storyId: number): boolean {
  return (
    db
      .select({ storyId: schema.summaries.storyId })
      .from(schema.summaries)
      .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, PROMPT_VERSION)))
      .get() !== undefined
  );
}

export async function backfillStory(deps: BackfillStoryDeps, storyId: number): Promise<BackfillStoryOutcome> {
  const { db } = deps;
  const story = db.select().from(schema.stories).where(eq(schema.stories.id, storyId)).get();
  if (!story) return { kind: 'refused', reason: `there is no story ${storyId}` };
  const { editionDate } = story;
  if (hasSummary(db, storyId)) {
    return {
      kind: 'refused',
      reason: `story ${storyId} already has a summary, so it is in the ${editionDate} edition`,
    };
  }
  const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
  if (edition?.status === 'rejected') {
    return { kind: 'refused', reason: `the ${editionDate} edition was rejected; a story is never added to it` };
  }

  try {
    await deps.runStory(storyId);
  } catch (err) {
    const cause = storyDropCause(err) ?? (err instanceof Error ? err.message : String(err));
    // The run never started (e.g. one is already running): say so, not "dropped".
    if (err instanceof Error && err.name === 'WorkflowExecutionAlreadyStartedError') {
      return { kind: 'refused', reason: `story-${storyId} is already running; wait for it to finish` };
    }
    return { kind: 'dropped', editionDate, cause };
  }
  // The child discards a summary that fails; one that passes is stored.
  if (!hasSummary(db, storyId)) {
    return { kind: 'dropped', editionDate, cause: 'the run completed but stored no summary' };
  }

  // Re-read: the edition's own run may have published while the story ran.
  const now = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
  if (now?.status !== 'published') return { kind: 'summarized', editionDate };
  const { storyCount } = await deps.refreshPublishedEdition({ editionDate });
  try {
    const { keys } = await deps.exportEdition({ editionDate });
    return { kind: 'republished', editionDate, storyCount, keys };
  } catch (err) {
    return { kind: 'export-failed', editionDate, storyCount, cause: err instanceof Error ? err.message : String(err) };
  }
}

/** The CLI's words for an outcome, and whether it counts as success. */
export function backfillStoryReport(storyId: number, outcome: BackfillStoryOutcome): { ok: boolean; text: string } {
  switch (outcome.kind) {
    case 'refused':
      return { ok: false, text: `story:backfill: ${outcome.reason}. Nothing was run.` };
    case 'dropped':
      return {
        ok: false,
        text: `Story ${storyId} was dropped again, so the ${outcome.editionDate} edition is unchanged: ${outcome.cause}`,
      };
    case 'summarized':
      return {
        ok: true,
        text: `Story ${storyId} passed the fact check. The ${outcome.editionDate} edition is not published yet; its run will include the story when it renders.`,
      };
    case 'republished':
      return {
        ok: true,
        text: `Story ${storyId} passed the fact check and is in the ${outcome.editionDate} edition (${outcome.storyCount} stories). Exported: ${outcome.keys.length} objects.`,
      };
    case 'export-failed':
      return {
        ok: false,
        text: `Story ${storyId} passed and the local ${outcome.editionDate} edition now has ${outcome.storyCount} stories, but the web export failed: ${outcome.cause}. Retry with: pnpm export:edition ${outcome.editionDate}`,
      };
  }
}

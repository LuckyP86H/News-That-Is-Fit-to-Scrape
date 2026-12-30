// Backfill one dropped story into its edition (`pnpm story:backfill <storyId>`;
// the CLI is story-backfill.ts). 2026-12-29 story-520: the fact check dropped
// a story from an edition that then published, and nothing could add it back.
//
// The story runs again through the same storyWorkflow (summary, fact check,
// one rewrite), so a summary that is still wrong is dropped again and nothing
// changes. Only a summary that passes reaches the edition: for a published
// edition the local files and count are refreshed and the web export runs,
// which rebuilds every page from the database. For an edition already
// rendered as a draft, the draft is re-rendered, since publishing only copies
// the draft file. For an edition not yet rendered, its own run renders the
// story when it gets there.
//
// A story that already has a summary is not refused outright: an earlier
// backfill may have stored the summary and then died before the refresh or
// export, and refusing would leave the story out of the published files with
// no way back in. Instead the refresh/export (or draft re-render) runs again
// without re-running the story; every step is idempotent.
import { storyDropCause } from '@newsroom/core';
import { type Db, schema } from '@newsroom/core/db';
import { eq } from 'drizzle-orm';

export interface BackfillStoryDeps {
  db: Db;
  /** Runs storyWorkflow for the story to completion; rejects with the run's failure. */
  runStory: (storyId: number) => Promise<void>;
  refreshPublishedEdition: (input: { editionDate: string }) => Promise<{ storyCount: number }>;
  /** Re-renders a draft edition from the database, keeping its layout. */
  renderEdition: (input: {
    editionDate: string;
    missingSources: string[];
    layout: 'preserve';
  }) => Promise<{ storyCount: number; alreadyPublished: boolean }>;
  exportEdition: (input: { editionDate: string }) => Promise<{ keys: string[] }>;
}

export type BackfillStoryOutcome =
  /** Nothing was run or changed. */
  | { kind: 'refused'; reason: string }
  /** The story ran and was dropped again; nothing changed. */
  | { kind: 'dropped'; editionDate: string; cause: string }
  /**
   * The story has a summary and the edition is not published yet: a draft was
   * re-rendered with it, or the edition's own run will render it.
   * `alreadySummarized` when no story run was needed (a re-run after an
   * earlier backfill stored the summary).
   */
  | { kind: 'summarized'; editionDate: string; draftRendered: boolean; alreadySummarized: boolean }
  /** The summary is stored and the published edition was refreshed and exported. */
  | { kind: 'republished'; editionDate: string; storyCount: number; keys: string[]; alreadySummarized: boolean }
  /** The summary is stored and the local edition was refreshed, but the web export failed. */
  | { kind: 'export-failed'; editionDate: string; storyCount: number; cause: string; alreadySummarized: boolean }
  /** The summary is stored, but refreshing the edition's files failed; re-running retries the refresh. */
  | { kind: 'refresh-failed'; editionDate: string; cause: string }
  /** The summary is stored, but the edition was rejected while the story ran; it is not added. */
  | { kind: 'edition-rejected'; editionDate: string };

/**
 * Any prompt version counts: the renderers show a story's newest stored
 * summary whatever its version (`editionSummaries` in @newsroom/core/db), so
 * a story with only an older version's summary is already in its edition.
 * Checking only the current version would re-run (and re-buy) such a story,
 * while `stillDropped` in status already treats it as backfilled.
 */
function hasSummary(db: Db, storyId: number): boolean {
  return (
    db
      .select({ storyId: schema.summaries.storyId })
      .from(schema.summaries)
      .where(eq(schema.summaries.storyId, storyId))
      .get() !== undefined
  );
}

type EditionRow = typeof schema.editions.$inferSelect;

/** Puts a stored summary into its edition, whatever state the edition is in now. */
async function finishBackfill(
  deps: BackfillStoryDeps,
  editionDate: string,
  edition: EditionRow | undefined,
  alreadySummarized: boolean,
): Promise<BackfillStoryOutcome> {
  if (edition?.status === 'rejected') return { kind: 'edition-rejected', editionDate };
  if (edition?.status === 'draft') {
    // Already rendered: publishing copies the draft file, so the story only
    // reaches readers if the draft is re-rendered with it.
    let rendered: { storyCount: number; alreadyPublished: boolean };
    try {
      rendered = await deps.renderEdition({ editionDate, missingSources: edition.missingSources, layout: 'preserve' });
    } catch (err) {
      return { kind: 'refresh-failed', editionDate, cause: err instanceof Error ? err.message : String(err) };
    }
    if (!rendered.alreadyPublished) {
      // Re-read: the edition may have been rejected or published while the
      // draft rendered. Published goes through refresh+export below, so the
      // export cannot be one that ran before the summary landed.
      const now = deps.db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
      if (now?.status === 'rejected') return { kind: 'edition-rejected', editionDate };
      if (now?.status !== 'published') {
        return { kind: 'summarized', editionDate, draftRendered: true, alreadySummarized };
      }
    }
  } else if (edition?.status !== 'published') {
    // No edition row yet: not rendered, so its own run picks the story up.
    return { kind: 'summarized', editionDate, draftRendered: false, alreadySummarized };
  }

  let storyCount: number;
  try {
    ({ storyCount } = await deps.refreshPublishedEdition({ editionDate }));
  } catch (err) {
    return { kind: 'refresh-failed', editionDate, cause: err instanceof Error ? err.message : String(err) };
  }
  try {
    const { keys } = await deps.exportEdition({ editionDate });
    return { kind: 'republished', editionDate, storyCount, keys, alreadySummarized };
  } catch (err) {
    return {
      kind: 'export-failed',
      editionDate,
      storyCount,
      cause: err instanceof Error ? err.message : String(err),
      alreadySummarized,
    };
  }
}

export async function backfillStory(deps: BackfillStoryDeps, storyId: number): Promise<BackfillStoryOutcome> {
  const { db } = deps;
  const story = db.select().from(schema.stories).where(eq(schema.stories.id, storyId)).get();
  if (!story) return { kind: 'refused', reason: `there is no story ${storyId}` };
  const { editionDate } = story;
  const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
  if (edition?.status === 'rejected') {
    return { kind: 'refused', reason: `the ${editionDate} edition was rejected; a story is never added to it` };
  }
  if (hasSummary(db, storyId)) {
    // No story run: just make sure the edition's files and export carry the
    // summary an earlier backfill (or the edition's own run) stored.
    return finishBackfill(deps, editionDate, edition, true);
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

  // Re-read: the edition's own run may have rendered, published or rejected
  // it while the story ran.
  const now = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
  return finishBackfill(deps, editionDate, now, false);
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
    case 'summarized': {
      const passed = outcome.alreadySummarized
        ? `Story ${storyId} already has a summary`
        : `Story ${storyId} passed the fact check`;
      return {
        ok: true,
        text: outcome.draftRendered
          ? `${passed}. The ${outcome.editionDate} draft now includes it; it is not published yet.`
          : `${passed}. The ${outcome.editionDate} edition is not published yet; its run will include the story when it renders.`,
      };
    }
    case 'republished':
      return {
        ok: true,
        text: outcome.alreadySummarized
          ? `Story ${storyId} already had a summary; the ${outcome.editionDate} edition was refreshed and exported with it (${outcome.storyCount} stories). Exported: ${outcome.keys.length} objects.`
          : `Story ${storyId} passed the fact check and is in the ${outcome.editionDate} edition (${outcome.storyCount} stories). Exported: ${outcome.keys.length} objects.`,
      };
    case 'export-failed':
      return {
        ok: false,
        text: `Story ${storyId} ${outcome.alreadySummarized ? 'already had a summary' : 'passed'} and the local ${outcome.editionDate} edition now has ${outcome.storyCount} stories, but the web export failed: ${outcome.cause}. Retry with: pnpm export:edition ${outcome.editionDate}`,
      };
    case 'refresh-failed':
      return {
        ok: false,
        text: `Story ${storyId} has a stored summary, but refreshing the ${outcome.editionDate} edition failed: ${outcome.cause}. The summary is kept; retry with: pnpm story:backfill ${storyId}`,
      };
    case 'edition-rejected':
      return {
        ok: false,
        text: `Story ${storyId} passed the fact check, but the ${outcome.editionDate} edition was rejected while it ran, so the story was not added to it.`,
      };
  }
}

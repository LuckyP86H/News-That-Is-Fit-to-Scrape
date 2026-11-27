// The console's progress state for one edition date, plus the pure rules
// the panel renders by. This module is deliberately free of server-only
// imports (no Temporal client, no database) so the client panel can import
// the predicate as a value, not just the types.
import type { DailyEditionResult, DroppedStory, EditionProgress, StoryDropReason } from '@newsroom/core';

/** Which start path produced a date's workflow run: a person (console/CLI) or the daily schedule. */
export type EditionRunSource = 'manual' | 'scheduled';

export type ProgressState =
  | { kind: 'running'; progress: EditionProgress; source: EditionRunSource }
  | { kind: 'finished'; result: DailyEditionResult; source: EditionRunSource }
  | { kind: 'not-running'; editionStatus?: string }
  | { kind: 'unreachable'; error: string };

/**
 * "Run now" is only ever offered for a date nothing has produced or is
 * producing: no workflow run of either origin (a run resolves to
 * 'running'/'finished') and no stored edition row. Anything else — a
 * running or finished scheduled run, a published/draft/rejected row —
 * makes starting a second run for the date a duplicate, so the panel does
 * not offer it and `startEdition` refuses it (PR #17 review fix).
 */
export function canRunNow(state: ProgressState): boolean {
  return state.kind === 'not-running' && state.editionStatus === undefined;
}

/** Human-readable label for one drop reason, for the operator panel (not the reader-facing edition). */
export function droppedStoryReasonLabel(reason: StoryDropReason): string {
  switch (reason) {
    case 'empty-source':
      return 'empty source';
    case 'summary-check-failed':
      return 'summary check failed';
    case 'failed':
      return 'failed';
  }
}

/** The panel's dropped-stories list, e.g. `story 2 (empty source), story 13 (summary check failed)`. */
export function formatDroppedStories(droppedStories: readonly DroppedStory[]): string {
  return droppedStories.map((d) => `story ${d.storyId} (${droppedStoryReasonLabel(d.reason)})`).join(', ');
}

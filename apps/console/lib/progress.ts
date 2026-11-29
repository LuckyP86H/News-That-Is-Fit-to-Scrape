// The console's progress state for one edition date, plus the pure rules
// the panel renders by. This module is deliberately free of server-only
// imports (no Temporal client, no database) so the client panel can import
// the predicate as a value, not just the types.
import type {
  DailyEditionResult,
  DroppedStory,
  DroppedVocabularyCard,
  EditionProgress,
  StoryDropReason,
} from '@newsroom/core';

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
    case 'summary-check-failed':
      return 'summary check failed';
    case 'failed':
      return 'failed';
  }
}

/** The panel's dropped-stories list, e.g. `story 13 (summary check failed), story 19 (failed)`. */
export function formatDroppedStories(droppedStories: readonly DroppedStory[]): string {
  // Sorted by storyId for a deterministic panel line (fix round, Nit 3):
  // child failures are recorded as children settle, so the workflow's
  // array order is settlement order, not ID order. Copy before sorting — the
  // workflow's array must not be mutated.
  return [...droppedStories]
    .sort((a, b) => a.storyId - b.storyId)
    .map((d) => `story ${d.storyId} (${droppedStoryReasonLabel(d.reason)})`)
    .join(', ');
}

/**
 * The panel's page-excerpts line, e.g. `16 of 18 enriched (1 paywall, 1
 * unsupported-host)`. Mirrors `formatPageExcerpts` in @newsroom/core (used
 * by `edition:report`); it is copied, not imported, because importing a
 * value from @newsroom/core would pull @temporalio/workflow into the client
 * bundle. The two are pinned to the same output by tests on both sides.
 */
export function formatPageExcerpts(counts: Readonly<Record<string, number>>): string {
  const entries = Object.entries(counts).filter(([, n]) => n > 0);
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  const enriched = counts.enriched ?? 0;
  const others = entries
    .filter(([k]) => k !== 'enriched')
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([k, n]) => `${n} ${k}`);
  return `${enriched} of ${total} enriched${others.length > 0 ? ` (${others.join(', ')})` : ''}`;
}

/**
 * The panel's dropped-vocabulary line, e.g. `2 cards — story 3 "agentic" (...)`.
 * Mirrors `formatDroppedVocabulary` in @newsroom/core (used by `edition:report`);
 * copied rather than imported as a runtime value so @temporalio/workflow never
 * enters the Next.js client bundle. Pinned to identical output by tests on both sides.
 */
export function formatDroppedVocabulary(cards: readonly DroppedVocabularyCard[]): string {
  if (cards.length === 0) return 'none';
  const sorted = [...cards].sort((a, b) => a.storyId - b.storyId || a.term.localeCompare(b.term));
  const items = sorted.map((c) => `story ${c.storyId} "${c.term}" (${c.reason})`).join('; ');
  return `${sorted.length} ${sorted.length === 1 ? 'card' : 'cards'} — ${items}`;
}

/**
 * Normalizes a progress-query payload from a workflow run (fix round,
 * Fix 1). Runs executed by pre-PR code have no `droppedStories` key at
 * all — the field did not exist — so an unguarded read in the panel
 * throws for any pre-deploy date still resolvable and for an old-code
 * run in flight during deploy. Default it to `[]` when absent. Pure, so
 * it lives here with the other panel rules; `lib/temporal.ts` applies it
 * at the point both payload paths enter the console. `droppedVocabulary`
 * stays `undefined` when absent so pre-P1 runs remain distinguishable, or
 * is shallow-copied when present.
 */
export function normalizeEditionProgress(progress: EditionProgress): EditionProgress {
  return {
    ...progress,
    droppedStories: progress.droppedStories ?? [],
    droppedVocabulary: Array.isArray(progress.droppedVocabulary) ? [...progress.droppedVocabulary] : undefined,
  };
}

/**
 * The finished-run counterpart of `normalizeEditionProgress`: a pre-PR run's
 * result has no `droppedStories` key. Step 12 adds the same tolerance for
 * `exportStatus`: a result from a pre-Step-12 run (or the rejected path)
 * has no such key, so it stays absent — the panel renders nothing about
 * the export — and a present-but-unrecognized value (a payload from a
 * newer deploy than this console) is dropped to absent rather than
 * rendered verbatim. `droppedVocabulary` stays `undefined` when absent or
 * is shallow-copied when present.
 */
export function normalizeDailyEditionResult(result: DailyEditionResult): DailyEditionResult {
  return {
    ...result,
    droppedStories: result.droppedStories ?? [],
    droppedVocabulary: Array.isArray(result.droppedVocabulary) ? [...result.droppedVocabulary] : undefined,
    exportStatus:
      result.exportStatus === 'exported' || result.exportStatus === 'failed' ? result.exportStatus : undefined,
  };
}

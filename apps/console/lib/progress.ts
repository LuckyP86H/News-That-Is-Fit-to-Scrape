// The console's progress state for one edition date, plus the pure rules
// the panel renders by. This module is deliberately free of server-only
// imports (no Temporal client, no database) so the client panel can import
// the predicate as a value, not just the types.
import type {
  DailyEditionResult,
  DroppedStory,
  DroppedVocabulary,
  EditionProgress,
  StoryDropReason,
  WakeWait,
} from '@newsroom/core';

/** Which start path produced a date's workflow run: a person (console/CLI) or the daily schedule. */
export type EditionRunSource = 'manual' | 'scheduled';

export type ProgressState =
  | { kind: 'running'; progress: EditionProgress; source: EditionRunSource }
  | { kind: 'finished'; result: DailyEditionResult; source: EditionRunSource }
  /** The run closed without completing; `status` is Temporal's close status, e.g. 'FAILED' or 'TERMINATED'. */
  | { kind: 'failed'; status: string; error: string; source: EditionRunSource; editionStatus?: string }
  | { kind: 'not-running'; editionStatus?: string }
  /**
   * The last attempt failed and the workflow retry policy (the schedule's: 2
   * minutes, 2 attempts) has not started the next one yet. Temporal already
   * reports that attempt RUNNING, but it has no workflow task to answer a
   * query; `startsAt` is when it starts, when known. `text` is @newsroom/core's
   * `retryText` in the edition time zone, made on the server: the very words
   * and clock time `pnpm status` and `edition:report` print (row 11 of
   * docs/recurring-errors.md: the console once showed this time in UTC).
   */
  | { kind: 'retrying'; source: EditionRunSource; startsAt?: string; text: string }
  /**
   * Temporal answered (the run is RUNNING) but no worker answered the progress
   * query in time: the worker is down or stuck. `pnpm status` says "running,
   * but no worker answered the progress query" for the same moment; the
   * console used to call it "Temporal is unreachable".
   */
  | { kind: 'no-worker'; source: EditionRunSource; error: string }
  | { kind: 'unreachable'; error: string };

/** How long the console waits for a run to answer the progress query. */
export const PROGRESS_QUERY_TIMEOUT_MS = 5_000;

/**
 * Whether a progress query failed because the run has no workflow task yet:
 * a workflow retry's next attempt waits out its backoff first. With a
 * deadline the server answers `9 FAILED_PRECONDITION: Workflow task is not
 * scheduled yet.`; without one the query blocked for the whole backoff
 * (PR #67 review: 18.7 s of a 20 s backoff). The client wraps the gRPC error
 * as the cause of a ServiceError, so this walks the cause chain.
 */
export function isAttemptPending(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e instanceof Error && depth < 5; depth++, e = e.cause) {
    const code = (e as { code?: unknown }).code;
    if ((code === undefined || code === 9) && /workflow task is not scheduled yet/i.test(e.message)) return true;
  }
  return false;
}

/**
 * "Run now" is offered for a date with no active or completed run and no
 * finalized edition row — including when an earlier run failed and rolled back,
 * and when a run that closed without completing (terminated, or failed after
 * rendering) left only a 'draft' row: nothing is producing that draft, and a
 * new run re-renders it from the date's stories. A published or rejected row
 * still blocks it (PR #17 review fix).
 */
export function canRunNow(state: ProgressState): boolean {
  if (state.kind === 'not-running') return state.editionStatus === undefined;
  if (state.kind === 'failed') return state.editionStatus === undefined || state.editionStatus === 'draft';
  return false;
}

/**
 * The panel's line for a run that closed without completing. Only a failed or
 * cancelled run gets to roll its date back; a terminated or timed-out run runs
 * no code at all, so its clustered stories (and any draft) are still there.
 */
export function failedRunText(state: { status: string; error: string }): string {
  switch (state.status) {
    case 'TERMINATED':
    case 'TIMED_OUT':
      return `Run ${state.status === 'TERMINATED' ? 'terminated' : 'timed out'}: ${state.error}. Nothing was rolled back; Run now picks up the date's stories again.`;
    case 'CANCELED':
      return `Run cancelled: ${state.error}`;
    default:
      return `Run failed: ${state.error}`;
  }
}

/** A CLI fragment ("retrying: …") as a panel sentence ("Retrying: ….") — same words, same clock time. */
export function sentence(fragment: string): string {
  const text = fragment.trim();
  if (text === '') return '';
  return `${text[0]?.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`;
}

/** The panel's line for a run no worker answers; it opens with `pnpm status`'s words for that moment. */
export function noWorkerText(error: string): string {
  return `Running, but no worker answered the progress query (${error}). Check that the worker is running.`;
}

/**
 * Whether the panel polls the progress query for this state. Everything but a
 * finished run can still change (a run starts, a retry begins, Temporal comes
 * back), so a state added later polls unless it is listed here.
 */
export function shouldPoll(state: ProgressState): boolean {
  return state.kind !== 'finished';
}

/**
 * What the rest of the page (Recent editions) may need to be re-rendered for:
 * a key that changes whenever the date's stored edition row can have changed.
 * The panel calls router.refresh() when it changes (row 12 of
 * docs/recurring-errors.md: the list stayed stale after a publish). `null`
 * means "no news" (Temporal unreachable, a retry backoff, no worker), so a
 * flapping connection never triggers a refresh. The run's kind is part of the
 * key on purpose: a reject sets stage 'rejected' before it writes the row, and
 * the move to 'finished' then refreshes once more, after the row is final.
 */
export function refreshKey(state: ProgressState): string | null {
  switch (state.kind) {
    case 'running':
      return `running:${state.progress.stage}`;
    case 'finished':
      return `finished:${state.result.stage}`;
    case 'failed':
      return `failed:${state.status}:${state.editionStatus ?? ''}`;
    case 'not-running':
      return `not-running:${state.editionStatus ?? ''}`;
    default:
      return null;
  }
}

/**
 * The edition date of an instant in a time zone (YYYY-MM-DD), for the panel's
 * midnight rollover check. Client-safe (Intl only): @newsroom/core's
 * editionDateForInstant would pull the workflow package into the client bundle.
 */
export function editionDateAt(instant: Date, timeZone: string): string {
  // Built from parts, not a locale's format shape: a browser whose en-CA is
  // not YYYY-MM-DD must not break the rollover comparison.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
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

/**
 * The panel's dropped-stories list, e.g. `story 13 (summary check failed), story 19 (failed)`.
 * When the run recorded causes (2026-12-29 story-520), one story per line with
 * its cause, e.g. `story 19 (failed): summarizeStory: …`, mirroring
 * `edition:report` (apps/worker/src/edition-report-format.ts); the panel
 * keeps the line breaks.
 */
export function formatDroppedStories(droppedStories: readonly DroppedStory[]): string {
  // Sorted by storyId for a deterministic panel line (fix round, Nit 3):
  // child failures are recorded as children settle, so the workflow's
  // array order is settlement order, not ID order. Copy before sorting — the
  // workflow's array must not be mutated.
  const sorted = [...droppedStories].sort((a, b) => a.storyId - b.storyId);
  if (sorted.some((d) => d.cause)) {
    return sorted
      .map((d) => `story ${d.storyId} (${droppedStoryReasonLabel(d.reason)})${d.cause ? `: ${d.cause}` : ''}`)
      .join('\n');
  }
  return sorted.map((d) => `story ${d.storyId} (${droppedStoryReasonLabel(d.reason)})`).join(', ');
}

/**
 * The panel's dropped-vocabulary line. Mirrors `formatDroppedVocabulary` in
 * @newsroom/core, copied for the reason given on `formatPageExcerpts` below.
 */
export function formatDroppedVocabulary(dropped: readonly DroppedVocabulary[]): string {
  return [...dropped]
    .sort((a, b) => a.storyId - b.storyId || (a.term ?? '').localeCompare(b.term ?? ''))
    .map((d) => {
      const card = d.term === undefined ? 'all cards' : `"${d.term}"`;
      const why = d.status === 'unchecked' ? `unchecked: ${d.reason}` : d.reason;
      return `story ${d.storyId} ${card} (${why})`;
    })
    .join('; ');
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
 * A run waiting at the sustainable-wake gate (stage 'waiting-for-wake').
 * Mirrors `wakeWaitText` in @newsroom/core (pnpm status, edition:report);
 * duplicated because that module pulls the Temporal workflow package into
 * this client bundle — keep the two in sync. Clock times in the edition's
 * time zone, so the server render and the browser agree.
 */
export function formatWakeWait(wait: WakeWait, timeZone = 'America/Toronto'): string {
  const at = (iso: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
      new Date(iso),
    );
  const why = wait.last === 'check-failed' ? 'the wake check did not complete' : 'lid closed';
  return `Waiting for the Mac to wake since ${at(wait.since)} (${why}; ${wait.checks} ${wait.checks === 1 ? 'check' : 'checks'}; gives up at ${at(wait.deadline)}). Open the lid, or connect power and a display, and it runs within minutes.`;
}

/**
 * Normalizes a progress-query payload from a workflow run (fix round,
 * Fix 1). Runs executed by pre-PR code have no `droppedStories` key at
 * all — the field did not exist — so an unguarded read in the panel
 * throws for any pre-deploy date still resolvable and for an old-code
 * run in flight during deploy. Default it to `[]` when absent. Pure, so
 * it lives here with the other panel rules; `lib/temporal.ts` applies it
 * at the point both payload paths enter the console.
 */
export function normalizeEditionProgress(progress: EditionProgress): EditionProgress {
  return { ...progress, droppedStories: progress.droppedStories ?? [] };
}

/**
 * The finished-run counterpart of `normalizeEditionProgress`: a pre-PR run's
 * result has no `droppedStories` key. Step 12 adds the same tolerance for
 * `exportStatus`: a result from a pre-Step-12 run (or the rejected path)
 * has no such key, so it stays absent — the panel renders nothing about
 * the export — and a present-but-unrecognized value (a payload from a
 * newer deploy than this console) is dropped to absent rather than
 * rendered verbatim.
 */
export function normalizeDailyEditionResult(result: DailyEditionResult): DailyEditionResult {
  return {
    ...result,
    droppedStories: result.droppedStories ?? [],
    exportStatus:
      result.exportStatus === 'exported' || result.exportStatus === 'failed' ? result.exportStatus : undefined,
  };
}

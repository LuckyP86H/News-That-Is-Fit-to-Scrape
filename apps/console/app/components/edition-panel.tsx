'use client';

// Live panel for one date's edition: polls progressQuery (through a server action)
// 3 seconds after the previous poll finished, draws the story progress bar, and
// sends the approve/reject updates. Validator refusals from the workflow are
// shown verbatim as errors. When what it sees can have changed the stored
// edition row, it re-renders the page so Recent editions follows (row 12 of
// docs/recurring-errors.md); after midnight in the edition time zone it does
// the same, and the page remounts it for the new date.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { approveAction, getProgressAction, rejectAction, runNowAction } from '@/app/actions';
import {
  canRunNow,
  editionDateAt,
  failedRunText,
  formatDroppedStories,
  formatDroppedVocabulary,
  formatPageExcerpts,
  formatWakeWait,
  noWorkerText,
  refreshKey,
  sentence,
  shouldPoll,
} from '@/lib/progress';
import type { ActionOutcome, ProgressState } from '@/lib/temporal';

const POLL_MS = 3_000;

const STAGE_LABELS: Record<string, string> = {
  'not-started': 'Not started',
  'waiting-for-wake': 'Waiting for wake',
  fetching: 'Fetching',
  deduping: 'Deduplicating',
  clustering: 'Clustering',
  enriching: 'Enriching',
  summarizing: 'Summarizing',
  rendering: 'Rendering',
  'awaiting-approval': 'Awaiting approval',
  publishing: 'Publishing',
  published: 'Published',
  rejected: 'Rejected',
  draft: 'Draft',
  failed: 'Failed',
  retrying: 'Retrying',
  'no-worker': 'No worker',
  unreachable: 'Unreachable',
};

function rawStage(state: ProgressState): string {
  if (state.kind === 'running') return state.progress.stage;
  if (state.kind === 'finished') return state.result.stage;
  if (state.kind === 'failed') return 'failed';
  if (state.kind === 'retrying') return 'retrying';
  if (state.kind === 'no-worker') return 'no-worker';
  if (state.kind === 'not-running') return state.editionStatus ?? 'not-started';
  return 'unreachable';
}

function formatStage(stage: string): string {
  return STAGE_LABELS[stage] ?? stage.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function stageBadgeTone(state: ProgressState): string {
  const stage = rawStage(state);
  if (stage === 'published') return 'bg-status-ok-bg text-status-ok';
  if (stage === 'failed' || stage === 'unreachable' || stage === 'rejected') {
    return 'bg-status-err-bg text-status-err';
  }
  if (
    stage === 'awaiting-approval' ||
    stage === 'retrying' ||
    stage === 'no-worker' ||
    stage === 'waiting-for-wake' ||
    stage === 'draft'
  ) {
    return 'bg-status-warn-bg text-status-warn';
  }
  if (state.kind === 'running') return 'bg-accent-soft text-accent';
  return 'bg-sunk text-ink-2';
}

export default function EditionPanel({
  date,
  timeZone,
  initial,
}: {
  date: string;
  /** The edition time zone, from the server's environment (a client component cannot read it). */
  timeZone: string;
  initial: ProgressState;
}) {
  const router = useRouter();
  const [state, setState] = useState<ProgressState>(initial);
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const refresh = useCallback(async () => {
    try {
      setState(await getProgressAction(date));
    } catch {
      // Keep the last known state; the next poll retries.
    }
  }, [date]);

  // Recent editions is server-rendered: re-render the page when the state
  // shows the stored row can have changed (draft written, published,
  // rejected, rolled back). The panel keeps its own state across the refresh.
  const lastKey = useRef(refreshKey(initial));
  useEffect(() => {
    const key = refreshKey(state);
    if (key === null || key === lastKey.current) return;
    lastKey.current = key;
    router.refresh();
  }, [state, router]);

  // Past midnight in the edition time zone this panel's date is yesterday:
  // re-render the page once for the new date (page.tsx keys the panel by date,
  // so it remounts). Once per date, so a server whose clock disagrees cannot loop.
  const rolledOverFrom = useRef<{ date: string; at: number } | null>(null);
  const checkRollover = useCallback(() => {
    if (editionDateAt(new Date(), timeZone) === date) return;
    // A client clock ahead of the server refreshes before the server's
    // midnight and would spend a once-ever guard; retry at most every
    // 5 minutes instead, so skew self-heals without a refresh loop.
    const last = rolledOverFrom.current;
    if (last?.date === date && Date.now() - last.at < 5 * 60_000) return;
    rolledOverFrom.current = { date, at: Date.now() };
    router.refresh();
  }, [date, timeZone, router]);

  // One poll in flight at a time: the next one is scheduled only after the
  // previous one settled. Server actions run one at a time per client, so a
  // fixed interval whose polls outlast it (5-20 s while Temporal or the worker
  // is down) queued them without bound ahead of Approve, Reject and refreshes.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        checkRollover();
        if (shouldPoll(stateRef.current)) await refresh();
      } finally {
        // Reschedule even if the rollover check throws: polling must not die
        // for the life of the tab over one bad date computation.
        if (!stopped) timer = setTimeout(tick, POLL_MS);
      }
    };
    timer = setTimeout(tick, POLL_MS);
    // A Mac waking from sleep shows the tab again: check the date at once.
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkRollover();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh, checkRollover]);

  const act = async (name: string, action: (d: string) => Promise<ActionOutcome>) => {
    if (busyRef.current !== null) return;
    busyRef.current = name;
    setBusy(name);
    try {
      const result = await action(date);
      setOutcome(result);
      await refresh();
    } catch (err) {
      setOutcome({ ok: false, message: err instanceof Error ? err.message : String(err) });
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const progress = state.kind === 'running' ? state.progress : state.kind === 'finished' ? state.result : undefined;
  const total = progress?.storiesTotal ?? 0;
  const done = progress?.storiesDone ?? 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const stage = rawStage(state);
  const stageText = formatStage(stage);
  const isRunning = state.kind === 'running';
  const isFinished = state.kind === 'finished';
  const displayPct = Math.min(100, Math.max(0, isFinished && state.result.stage === 'published' ? 100 : pct));
  // Approve/Reject are only accepted in awaiting-approval; anywhere else the
  // workflow's validator refuses them, so the buttons stay disabled until
  // then instead of offering a click that is guaranteed to fail (PR #16 nit).
  const awaitingApproval = isRunning && progress?.stage === 'awaiting-approval';

  const hasRetry = state.kind === 'retrying';
  const hasWakeWait = Boolean(progress && progress.stage === 'waiting-for-wake' && progress.wakeWait);
  const hasMissingSources = Boolean(progress && progress.missingSources.length > 0);
  const hasDroppedStories = Boolean(progress && progress.droppedStories.length > 0);
  const hasDroppedVocabulary = Boolean(progress?.droppedVocabulary && progress.droppedVocabulary.length > 0);
  const hasPageExcerpts = Boolean(progress?.pageExcerpts && Object.keys(progress.pageExcerpts).length > 0);
  const hasDecision = Boolean(progress?.decision);
  const hasExportStatus = Boolean(state.kind === 'finished' && state.result.exportStatus);
  const isScheduled = (state.kind === 'running' || state.kind === 'finished') && state.source === 'scheduled';
  const hasEvidence =
    hasRetry ||
    hasWakeWait ||
    hasMissingSources ||
    hasDroppedStories ||
    hasDroppedVocabulary ||
    hasPageExcerpts ||
    hasDecision ||
    hasExportStatus ||
    isScheduled;
  const hasBodyAboveEvidence =
    state.kind === 'unreachable' ||
    state.kind === 'failed' ||
    state.kind === 'no-worker' ||
    Boolean(progress) ||
    state.kind === 'not-running';

  return (
    <section className="rounded-card border border-rule bg-gradient-to-b from-panel-hi to-paper-2 p-6 shadow-panel">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-rule pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h2 className="font-display text-lg font-medium tracking-tight tabular-nums text-ink">
            Edition <time dateTime={date}>{date}</time>
          </h2>
          <span
            data-testid="edition-stage"
            data-stage={stage}
            className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-pill px-2.5 py-1 text-xs font-medium leading-none transition-colors duration-[140ms] ease-[var(--ease)] motion-reduce:transition-none ${stageBadgeTone(state)}`}
          >
            {stageText}
          </span>
        </div>
        <Link
          href={`/editions/${date}`}
          className="-ml-2.5 inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-part px-2.5 py-1.5 text-sm font-medium text-accent transition-colors duration-[140ms] ease-[var(--ease)] hover:bg-accent-soft motion-safe:active:translate-y-px motion-reduce:transition-none sm:ml-0 sm:-mr-2.5"
        >
          <span>Open edition</span>
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4 shrink-0"
            aria-hidden="true"
          >
            <path d="M6 3.5L10.5 8 6 12.5" />
          </svg>
        </Link>
      </div>

      {state.kind === 'unreachable' && (
        <p
          role="alert"
          aria-atomic="true"
          className="mt-4 break-words rounded-part border border-status-err/30 bg-status-err-bg px-4 py-3 text-sm leading-relaxed text-status-err"
        >
          Temporal is unreachable: {state.error}
        </p>
      )}
      {state.kind === 'failed' && (
        <p
          role="alert"
          aria-atomic="true"
          className="mt-4 break-words rounded-part border border-status-err/30 bg-status-err-bg px-4 py-3 text-sm leading-relaxed text-status-err"
        >
          {failedRunText(state)}
        </p>
      )}
      {state.kind === 'no-worker' && (
        <p
          role="status"
          aria-atomic="true"
          data-testid="no-worker"
          className="mt-4 break-words rounded-part border border-status-warn/30 bg-status-warn-bg px-4 py-3 text-sm leading-relaxed text-status-warn"
        >
          {noWorkerText(state.error)}
        </p>
      )}

      {progress && (
        <div className="mt-5">
          <div className="flex items-baseline justify-between gap-4 text-sm tabular-nums">
            <span className="text-ink-2">
              Summaries:{' '}
              <span data-testid="stories-done" className="font-medium text-ink">
                {done}
              </span>{' '}
              /{' '}
              <span data-testid="stories-total" className="font-medium text-ink">
                {total}
              </span>
            </span>
            <span className="text-xs font-medium text-muted">{displayPct}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Stories summarized"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={displayPct}
            aria-valuetext={`${done} of ${total} stories (${displayPct}%)`}
            className="mt-2 h-2.5 w-full overflow-hidden rounded-pill bg-sunk"
          >
            <div
              className={`h-full w-full origin-left rounded-pill transition-transform duration-[300ms] ease-[var(--ease)] motion-reduce:transition-none ${
                isFinished && state.result.stage === 'published' ? 'bg-status-ok' : 'bg-accent'
              }`}
              style={{ transform: `scaleX(${displayPct / 100})` }}
            />
          </div>
        </div>
      )}

      {state.kind === 'not-running' && !state.editionStatus && (
        <p className="mt-5 text-sm leading-relaxed text-ink-2">No edition for this date yet.</p>
      )}
      {state.kind === 'not-running' && state.editionStatus && (
        <p className="mt-5 text-sm leading-relaxed text-ink-2">
          Not running. Stored edition status: {formatStage(state.editionStatus)}.
        </p>
      )}

      {hasEvidence && (
        <dl
          className={`divide-y divide-rule text-sm tabular-nums ${
            hasBodyAboveEvidence ? 'mt-5 border-t border-rule' : 'mt-1'
          }`}
        >
          {state.kind === 'retrying' && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Retry</dt>
              <dd data-testid="retry-line" className="min-w-0 break-words leading-relaxed text-status-warn">
                {sentence(state.text)}
              </dd>
            </div>
          )}
          {progress && progress.stage === 'waiting-for-wake' && progress.wakeWait && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Wake gate</dt>
              <dd data-testid="wake-wait" className="min-w-0 break-words leading-relaxed text-status-warn">
                {formatWakeWait(progress.wakeWait, timeZone)}
              </dd>
            </div>
          )}
          {progress && progress.missingSources.length > 0 && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Missing sources</dt>
              <dd className="min-w-0 break-words leading-relaxed text-status-warn">
                {progress.missingSources.join(', ')}
              </dd>
            </div>
          )}
          {progress && progress.droppedStories.length > 0 && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Dropped stories</dt>
              <dd className="min-w-0 whitespace-pre-line break-words leading-relaxed text-status-warn">
                {formatDroppedStories(progress.droppedStories)}
              </dd>
            </div>
          )}
          {progress?.droppedVocabulary && progress.droppedVocabulary.length > 0 && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Dropped vocabulary</dt>
              <dd className="min-w-0 break-words leading-relaxed text-status-warn">
                {formatDroppedVocabulary(progress.droppedVocabulary)}
              </dd>
            </div>
          )}
          {progress?.pageExcerpts && Object.keys(progress.pageExcerpts).length > 0 && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Page excerpts</dt>
              <dd className="min-w-0 break-words leading-relaxed text-ink-2">
                {formatPageExcerpts(progress.pageExcerpts)}
              </dd>
            </div>
          )}
          {progress?.decision && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Decision</dt>
              <dd className="min-w-0 break-words leading-relaxed text-ink-2">{progress.decision}</dd>
            </div>
          )}
          {state.kind === 'finished' && state.result.exportStatus && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Web export</dt>
              <dd
                className={
                  state.result.exportStatus === 'exported'
                    ? 'min-w-0 break-words leading-relaxed text-status-ok'
                    : 'min-w-0 break-words leading-relaxed text-status-warn'
                }
              >
                {state.result.exportStatus === 'exported' ? 'exported' : 'failed (edition still published)'}
              </dd>
            </div>
          )}
          {isScheduled && (
            <div className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium text-muted">Schedule</dt>
              <dd data-testid="edition-source" className="min-w-0 break-words leading-relaxed text-ink-2">
                This run was started by the daily schedule.
              </dd>
            </div>
          )}
        </dl>
      )}

      {awaitingApproval && (
        <p
          id="edition-approval-note"
          className="mt-5 rounded-part border border-accent/25 bg-accent-soft px-4 py-3 text-sm leading-relaxed text-ink"
        >
          Approve publishes this edition and Reject leaves it unpublished. Unanswered approvals auto-publish after the
          timeout.
        </p>
      )}

      {(canRunNow(state) || isRunning) && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {canRunNow(state) && (
            <button
              type="button"
              aria-disabled={busy !== null}
              aria-busy={busy === 'run'}
              onClick={() => startTransition(() => void act('run', runNowAction))}
              className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-pill bg-accent px-5 py-2 text-sm font-medium text-accent-ink shadow-part transition-colors duration-[140ms] ease-[var(--ease)] not-aria-disabled:hover:opacity-90 not-aria-disabled:motion-safe:active:translate-y-px aria-disabled:cursor-not-allowed aria-disabled:opacity-55 motion-reduce:transition-none"
            >
              {busy === 'run' ? 'Starting…' : 'Run now'}
            </button>
          )}
          {isRunning && (
            <>
              <button
                type="button"
                disabled={!awaitingApproval}
                aria-disabled={busy !== null || !awaitingApproval}
                aria-busy={busy === 'approve'}
                aria-describedby={awaitingApproval ? 'edition-approval-note' : 'edition-approval-wait'}
                onClick={() => startTransition(() => void act('approve', approveAction))}
                className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-pill bg-status-ok px-5 py-2 text-sm font-medium text-accent-ink shadow-part transition-colors duration-[140ms] ease-[var(--ease)] enabled:not-aria-disabled:hover:opacity-90 enabled:not-aria-disabled:motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55 aria-disabled:cursor-not-allowed aria-disabled:opacity-55 motion-reduce:transition-none"
              >
                {busy === 'approve' ? 'Approving…' : 'Approve'}
              </button>
              <button
                type="button"
                disabled={!awaitingApproval}
                aria-disabled={busy !== null || !awaitingApproval}
                aria-busy={busy === 'reject'}
                aria-describedby={awaitingApproval ? 'edition-approval-note' : 'edition-approval-wait'}
                onClick={() => startTransition(() => void act('reject', rejectAction))}
                className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-pill border border-status-err bg-status-err-bg px-5 py-2 text-sm font-medium text-status-err shadow-part transition-colors duration-[140ms] ease-[var(--ease)] enabled:not-aria-disabled:hover:bg-status-err enabled:not-aria-disabled:hover:text-accent-ink enabled:not-aria-disabled:motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55 aria-disabled:cursor-not-allowed aria-disabled:opacity-55 motion-reduce:transition-none"
              >
                {busy === 'reject' ? 'Rejecting…' : 'Reject'}
              </button>
            </>
          )}
        </div>
      )}

      {isRunning && !awaitingApproval && (
        <p id="edition-approval-wait" className="mt-4 text-sm leading-relaxed text-muted">
          Approve and Reject become available at{' '}
          <code className="rounded-sm bg-sunk px-1.5 py-0.5 font-mono text-xs text-ink">awaiting-approval</code>. The
          edition is {stageText.toLowerCase()} right now, so the workflow would refuse an update.
        </p>
      )}

      {outcome && (
        <p
          role={outcome.ok ? 'status' : 'alert'}
          aria-atomic="true"
          data-testid="action-outcome"
          className={`mt-4 break-words rounded-part border px-4 py-3 text-sm leading-relaxed ${
            outcome.ok
              ? 'border-status-ok/30 bg-status-ok-bg text-status-ok'
              : 'border-status-err/30 bg-status-err-bg text-status-err'
          }`}
        >
          {outcome.message}
        </p>
      )}

      {!awaitingApproval && (
        <p className="mt-6 border-t border-rule pt-3 text-xs leading-5 text-muted">
          At <code className="rounded-sm bg-sunk px-1 py-0.5 font-mono text-ink-2">awaiting-approval</code>, Approve
          publishes and Reject leaves the edition unpublished. Unanswered approvals auto-publish at timeout.
        </p>
      )}
    </section>
  );
}

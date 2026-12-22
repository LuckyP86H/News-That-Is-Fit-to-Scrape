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

function stageLabel(state: ProgressState): string {
  if (state.kind === 'running') return state.progress.stage;
  if (state.kind === 'finished') return state.result.stage;
  if (state.kind === 'failed') return 'failed';
  if (state.kind === 'retrying') return 'retrying';
  if (state.kind === 'no-worker') return 'no worker';
  if (state.kind === 'not-running') return state.editionStatus ?? 'not started';
  return 'unreachable';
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
  // fixed interval whose polls outlast it (5–20 s while Temporal or the worker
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
    setBusy(name);
    try {
      const result = await action(date);
      setOutcome(result);
      await refresh();
    } catch (err) {
      setOutcome({ ok: false, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const progress = state.kind === 'running' ? state.progress : state.kind === 'finished' ? state.result : undefined;
  const total = progress?.storiesTotal ?? 0;
  const done = progress?.storiesDone ?? 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const stage = stageLabel(state);
  const isRunning = state.kind === 'running';
  const isFinished = state.kind === 'finished';
  // Approve/Reject are only accepted in awaiting-approval; anywhere else the
  // workflow's validator refuses them, so the buttons stay disabled until
  // then instead of offering a click that is guaranteed to fail (PR #16 nit).
  const awaitingApproval = isRunning && progress?.stage === 'awaiting-approval';

  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          Edition {date}{' '}
          <span
            data-testid="edition-stage"
            className="ml-2 rounded-full bg-zinc-100 px-3 py-1 text-sm font-medium text-zinc-700 transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-zinc-800 dark:text-zinc-200"
          >
            {stage}
          </span>
        </h2>
        <Link
          href={`/editions/${date}`}
          className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          View edition →
        </Link>
      </div>

      {state.kind === 'unreachable' && (
        <p className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          Temporal is unreachable: {state.error}
        </p>
      )}
      {state.kind === 'failed' && (
        <p className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          {failedRunText(state)}
        </p>
      )}
      {state.kind === 'retrying' && (
        <p
          data-testid="retry-line"
          className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        >
          {sentence(state.text)}
        </p>
      )}
      {state.kind === 'no-worker' && (
        <p
          data-testid="no-worker"
          className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        >
          {noWorkerText(state.error)}
        </p>
      )}

      {progress && (
        <div className="mt-5">
          <div className="flex justify-between text-sm tabular-nums text-zinc-600 dark:text-zinc-400">
            <span>
              Summaries: <span data-testid="stories-done">{done}</span> /{' '}
              <span data-testid="stories-total">{total}</span>
            </span>
            <span>{pct}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Stories summarized"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={isFinished && state.result.stage === 'published' ? 100 : pct}
            className="mt-2 h-3 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
          >
            <div
              className="h-full rounded-full bg-blue-600 transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
              style={{ width: `${isFinished && state.result.stage === 'published' ? 100 : pct}%` }}
            />
          </div>
          {progress.stage === 'waiting-for-wake' && progress.wakeWait && (
            <p data-testid="wake-wait" className="mt-3 text-sm text-amber-700 dark:text-amber-400">
              {formatWakeWait(progress.wakeWait, timeZone)}
            </p>
          )}
          {progress.missingSources.length > 0 && (
            <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
              Missing sources: {progress.missingSources.join(', ')}
            </p>
          )}
          {progress.droppedStories.length > 0 && (
            <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">
              Dropped stories: {formatDroppedStories(progress.droppedStories)}
            </p>
          )}
          {progress.droppedVocabulary && progress.droppedVocabulary.length > 0 && (
            <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">
              Dropped vocabulary: {formatDroppedVocabulary(progress.droppedVocabulary)}
            </p>
          )}
          {progress.pageExcerpts && Object.keys(progress.pageExcerpts).length > 0 && (
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              Page excerpts: {formatPageExcerpts(progress.pageExcerpts)}
            </p>
          )}
          {progress.decision && (
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">Decision: {progress.decision}</p>
          )}
          {state.kind === 'finished' && state.result.exportStatus && (
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              Web export: {state.result.exportStatus === 'exported' ? 'exported' : 'failed (edition still published)'}
            </p>
          )}
        </div>
      )}

      {state.kind === 'not-running' && !state.editionStatus && (
        <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">No edition for this date yet.</p>
      )}
      {state.kind === 'not-running' && state.editionStatus && (
        <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">
          Not running. Stored edition status: {state.editionStatus}.
        </p>
      )}

      {(state.kind === 'running' || state.kind === 'finished') && state.source === 'scheduled' && (
        <p data-testid="edition-source" className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">
          This run was started by the daily schedule.
        </p>
      )}

      <div className="mt-6 flex flex-wrap gap-3">
        {canRunNow(state) && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => startTransition(() => void act('run', runNowAction))}
            className="rounded-full bg-zinc-900 px-5 py-2 text-sm font-medium text-white transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-zinc-800 disabled:opacity-50 motion-reduce:transition-none dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            {busy === 'run' ? 'Starting…' : 'Run now'}
          </button>
        )}
        {isRunning && (
          <>
            <button
              type="button"
              disabled={busy !== null || !awaitingApproval}
              onClick={() => startTransition(() => void act('approve', approveAction))}
              className="rounded-full bg-green-700 px-5 py-2 text-sm font-medium text-white transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-green-800 disabled:opacity-50 motion-reduce:transition-none"
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
            <button
              type="button"
              disabled={busy !== null || !awaitingApproval}
              onClick={() => startTransition(() => void act('reject', rejectAction))}
              className="rounded-full bg-red-600 px-5 py-2 text-sm font-medium text-white transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-red-700 disabled:opacity-50 motion-reduce:transition-none"
            >
              {busy === 'reject' ? 'Rejecting…' : 'Reject'}
            </button>
          </>
        )}
      </div>

      {isRunning && !awaitingApproval && (
        <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
          Approve and Reject unlock at{' '}
          <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">awaiting-approval</code> — the edition is {stage}{' '}
          right now, and the workflow would refuse an update.
        </p>
      )}

      {outcome && (
        <p
          role="status"
          data-testid="action-outcome"
          className={`mt-4 rounded-lg px-4 py-3 text-sm ${
            outcome.ok
              ? 'bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200'
              : 'bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200'
          }`}
        >
          {outcome.message}
        </p>
      )}
    </section>
  );
}

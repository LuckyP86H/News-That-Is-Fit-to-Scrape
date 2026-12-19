'use client';

// Live panel for one date's edition: polls progressQuery (through a server action)
// every 3 seconds, draws the story progress bar, and sends the approve/reject
// updates. Validator refusals from the workflow are shown verbatim as errors.
import Link from 'next/link';
import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { approveAction, getProgressAction, rejectAction, runNowAction } from '@/app/actions';
import {
  canRunNow,
  failedRunText,
  formatDroppedStories,
  formatDroppedVocabulary,
  formatPageExcerpts,
  formatWakeWait,
} from '@/lib/progress';
import type { ActionOutcome, ProgressState } from '@/lib/temporal';

const POLL_MS = 3_000;

function stageLabel(state: ProgressState): string {
  if (state.kind === 'running') return state.progress.stage;
  if (state.kind === 'finished') return state.result.stage;
  if (state.kind === 'failed') return 'failed';
  if (state.kind === 'retrying') return 'retrying';
  if (state.kind === 'not-running') return state.editionStatus ?? 'not started';
  return 'unreachable';
}

export default function EditionPanel({ date, initial }: { date: string; initial: ProgressState }) {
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

  useEffect(() => {
    const timer = setInterval(() => {
      if (
        stateRef.current.kind === 'running' ||
        stateRef.current.kind === 'retrying' ||
        stateRef.current.kind === 'failed' ||
        stateRef.current.kind === 'not-running' ||
        stateRef.current.kind === 'unreachable'
      )
        void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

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
            className="ml-2 rounded-full bg-zinc-100 px-3 py-1 text-sm font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
          >
            {stage}
          </span>
        </h2>
        <Link href={`/editions/${date}`} className="text-sm font-medium text-blue-600 hover:underline">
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
        <p className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          The last attempt failed; Temporal retries the run
          {state.startsAt ? ` at ${state.startsAt.slice(11, 16)} UTC` : ' after its backoff'}.
        </p>
      )}

      {progress && (
        <div className="mt-5">
          <div className="flex justify-between text-sm text-zinc-600 dark:text-zinc-400">
            <span>
              Summaries: <span data-testid="stories-done">{done}</span> /{' '}
              <span data-testid="stories-total">{total}</span>
            </span>
            <span>{pct}%</span>
          </div>
          <div className="mt-2 h-3 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-500"
              style={{ width: `${isFinished && state.result.stage === 'published' ? 100 : pct}%` }}
            />
          </div>
          {progress.stage === 'waiting-for-wake' && progress.wakeWait && (
            <p data-testid="wake-wait" className="mt-3 text-sm text-amber-700 dark:text-amber-400">
              {formatWakeWait(progress.wakeWait)}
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
            className="rounded-full bg-zinc-900 px-5 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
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
              className="rounded-full bg-green-600 px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
            <button
              type="button"
              disabled={busy !== null || !awaitingApproval}
              onClick={() => startTransition(() => void act('reject', rejectAction))}
              className="rounded-full bg-red-600 px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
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

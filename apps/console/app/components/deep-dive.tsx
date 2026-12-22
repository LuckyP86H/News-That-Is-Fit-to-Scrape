'use client';

// Step 10: the Deep dive button on one story of the edition page. Starting a
// dive starts `deepDiveWorkflow` for the story (a server action); while it
// runs, this component polls its progress query (stage, tools invoked,
// steps) every 2 seconds, and shows the finished briefing — from the
// workflow result, with the stored file as the reload path.
import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { getDeepDiveAction, readDeepDiveAction, startDeepDiveAction } from '@/app/actions';
import type { DeepDiveState } from '@/lib/temporal';

const POLL_MS = 2_000;

export default function DeepDive({ storyId, stored }: { storyId: number; stored: string | null }) {
  const [state, setState] = useState<DeepDiveState>({ kind: 'none' });
  const [briefing, setBriefing] = useState<string | null>(stored);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const refresh = useCallback(async () => {
    try {
      const next = await getDeepDiveAction(storyId);
      setState(next);
      if (next.kind === 'done') {
        if (next.progress.result) setBriefing(next.progress.result);
        else setBriefing(await readDeepDiveAction(storyId));
      }
    } catch {
      // Keep the last known state; the next poll retries.
    }
  }, [storyId]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (
        stateRef.current.kind === 'running' ||
        stateRef.current.kind === 'unreachable' ||
        stateRef.current.kind === 'none'
      ) {
        await refresh();
      }
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh]);

  const start = async () => {
    setBusy(true);
    try {
      const outcome = await startDeepDiveAction(storyId);
      setMessage(outcome.message);
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const progress = state.kind === 'running' || state.kind === 'done' ? state.progress : undefined;

  return (
    <div className="mt-4 rounded-lg bg-zinc-50 px-4 py-3 dark:bg-zinc-800/60">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || state.kind === 'running'}
          onClick={() => startTransition(() => void start())}
          className="rounded-full bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-zinc-800 disabled:opacity-50 motion-reduce:transition-none dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          {busy ? 'Starting…' : state.kind === 'running' ? 'Deep dive running…' : 'Deep dive'}
        </button>
        {progress && (
          <span className="text-sm tabular-nums text-zinc-600 dark:text-zinc-400">
            Stage: <span data-testid="deep-dive-stage">{progress.stage}</span>
            {progress.toolCalls.length > 0 && <> · Tools: {progress.toolCalls.join(', ')}</>}
            {progress.steps > 0 && <> · Steps: {progress.steps}</>}
          </span>
        )}
        {state.kind === 'unreachable' && <span className="text-sm text-red-700 dark:text-red-400">{state.error}</span>}
      </div>
      {message && (
        <p role="status" className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          {message}
        </p>
      )}
      {briefing && (
        <div className="mt-3 text-sm leading-6 text-zinc-700 dark:text-zinc-300">
          <p className="font-semibold">Deep dive briefing</p>
          <p className="mt-1 whitespace-pre-wrap">{briefing}</p>
        </div>
      )}
    </div>
  );
}

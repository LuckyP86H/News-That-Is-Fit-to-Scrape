'use client';

// Step 10: the Deep dive button on one story of the edition page. Starting a
// dive starts `deepDiveWorkflow` for the story (a server action); while it
// runs, this component polls its progress query (stage, tools invoked,
// steps) every 2 seconds, and shows the finished briefing from the workflow
// result, with the stored file as the reload path.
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
  const isActive =
    busy ||
    state.kind === 'running' ||
    state.kind === 'unreachable' ||
    Boolean(progress) ||
    Boolean(message) ||
    Boolean(briefing);

  return (
    <div className={isActive ? 'mt-4 rounded-part border border-rule bg-paper-2 px-4 py-3.5' : 'mt-4'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          disabled={busy || state.kind === 'running'}
          onClick={() => startTransition(() => void start())}
          className={`inline-flex min-h-10 cursor-pointer items-center justify-center whitespace-nowrap rounded-pill border px-4 py-2 text-sm font-medium text-ink shadow-[var(--shadow-part,none)] transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none ${
            isActive
              ? 'border-rule-strong bg-paper-3 hover:bg-sunk'
              : 'border-rule bg-paper-2 hover:border-rule-strong hover:bg-paper-3'
          }`}
        >
          {busy ? 'Starting…' : state.kind === 'running' ? 'Deep dive running…' : 'Deep dive'}
        </button>
        {progress && (
          <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-xs tabular-nums text-muted">
            <div className="flex items-baseline gap-1.5">
              <dt className="font-medium text-muted">Stage</dt>
              <dd className="text-ink-2">
                <span data-testid="deep-dive-stage">{progress.stage}</span>
              </dd>
            </div>
            {progress.toolCalls.length > 0 && (
              <div className="flex items-baseline gap-1.5">
                <dt className="font-medium text-muted">Tools</dt>
                <dd className="text-ink-2">{progress.toolCalls.join(', ')}</dd>
              </div>
            )}
            {progress.steps > 0 && (
              <div className="flex items-baseline gap-1.5">
                <dt className="font-medium text-muted">Steps</dt>
                <dd className="font-medium tabular-nums text-ink-2">{progress.steps}</dd>
              </div>
            )}
          </dl>
        )}
        {state.kind === 'unreachable' && (
          <p role="alert" className="rounded-part bg-status-err-bg px-3 py-1.5 text-sm text-status-err">
            {state.error}
          </p>
        )}
      </div>
      {message && (
        <p role="status" className="mt-2.5 text-sm leading-relaxed text-ink-2">
          {message}
        </p>
      )}
      {briefing && (
        <div className="mt-3.5 border-t border-rule pt-3 text-sm leading-relaxed text-ink-2">
          <p className="font-semibold text-ink">Deep dive briefing</p>
          <p className="mt-1.5 whitespace-pre-wrap text-pretty">{briefing}</p>
        </div>
      )}
    </div>
  );
}

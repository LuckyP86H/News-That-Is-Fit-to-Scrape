'use client';

// Step 10: the Deep dive button on one story of the edition page. Starting a
// dive starts `deepDiveWorkflow` for the story (a server action); while it
// runs, this component polls its progress query (stage, tools invoked,
// steps) every 2 seconds, and shows the finished briefing from the workflow
// result, with the stored file as the reload path.
import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { getDeepDiveAction, readDeepDiveAction, startDeepDiveAction } from '@/app/actions';
import type { ActionOutcome, DeepDiveState } from '@/lib/temporal';

const POLL_MS = 2_000;

function formatDeepDiveStage(stage: string): string {
  return stage.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export default function DeepDive({ storyId, stored }: { storyId: number; stored: string | null }) {
  const [state, setState] = useState<DeepDiveState>({ kind: 'none' });
  const [briefing, setBriefing] = useState<string | null>(stored);
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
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
    if (busyRef.current || stateRef.current.kind === 'running') return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await startDeepDiveAction(storyId);
      setOutcome(result);
      await refresh();
    } catch (err) {
      setOutcome({ ok: false, message: err instanceof Error ? err.message : String(err) });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const progress = state.kind === 'running' || state.kind === 'done' ? state.progress : undefined;
  const isUnavailable = busy || state.kind === 'running';
  const briefingParagraphs = (() => {
    if (!briefing) return [];
    const seen = new Map<string, number>();
    return briefing
      .trim()
      .split(/\r?\n\s*\r?\n/)
      .filter(Boolean)
      .map((text) => {
        const count = (seen.get(text) ?? 0) + 1;
        seen.set(text, count);
        return { key: `${text.slice(0, 32)}-${count}`, text };
      });
  })();
  const isActive =
    busy ||
    state.kind === 'running' ||
    state.kind === 'unreachable' ||
    Boolean(progress) ||
    Boolean(outcome) ||
    briefingParagraphs.length > 0;

  return (
    <div className={isActive ? 'mt-4 min-w-0 rounded-part border border-rule bg-paper-2 px-4 py-3.5' : 'mt-4 min-w-0'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          aria-disabled={isUnavailable}
          aria-busy={isUnavailable}
          onClick={() => startTransition(() => void start())}
          className={`inline-flex min-h-11 cursor-pointer items-center justify-center whitespace-nowrap rounded-pill border px-4 py-2 text-sm font-medium text-ink shadow-[var(--shadow-part,none)] transition-colors duration-[140ms] ease-[cubic-bezier(0.22,1,0.36,1)] not-aria-disabled:motion-safe:active:translate-y-px aria-disabled:cursor-not-allowed aria-disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none ${
            isActive
              ? 'border-rule-strong bg-paper-3 not-aria-disabled:hover:bg-sunk'
              : 'border-rule bg-paper-2 not-aria-disabled:hover:border-rule-strong not-aria-disabled:hover:bg-paper-3'
          }`}
        >
          {busy ? 'Starting…' : state.kind === 'running' ? 'Deep dive running…' : 'Deep dive'}
        </button>
        {progress && (
          <dl
            aria-label="Deep dive progress"
            className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1.5 text-xs tabular-nums text-muted"
          >
            <div className="flex items-baseline gap-1.5">
              <dt className="font-medium text-muted">Stage</dt>
              <dd className="font-medium text-ink">
                <span data-testid="deep-dive-stage" data-stage={progress.stage}>
                  {formatDeepDiveStage(progress.stage)}
                </span>
              </dd>
            </div>
            {progress.toolCalls.length > 0 && (
              <div className="flex min-w-0 items-baseline gap-1.5">
                <dt className="shrink-0 font-medium text-muted">Tools</dt>
                <dd className="min-w-0 break-words text-ink-2">{progress.toolCalls.join(', ')}</dd>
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
      </div>
      {state.kind === 'unreachable' && (
        <p
          role="alert"
          aria-atomic="true"
          className="mt-3 break-words rounded-part border border-status-err/30 bg-status-err-bg px-3.5 py-2.5 text-sm leading-relaxed text-status-err"
        >
          {state.error}
        </p>
      )}
      {outcome && (
        <p
          role={outcome.ok ? 'status' : 'alert'}
          aria-atomic="true"
          className={
            outcome.ok
              ? 'mt-3 break-words text-sm leading-relaxed text-ink-2'
              : 'mt-3 break-words rounded-part border border-status-err/30 bg-status-err-bg px-3.5 py-2.5 text-sm leading-relaxed text-status-err'
          }
        >
          {outcome.message}
        </p>
      )}
      {briefingParagraphs.length > 0 && (
        <section aria-label="Deep dive briefing" className="mt-3.5 min-w-0 border-t border-rule pt-3.5">
          <h3 className="font-display text-sm font-semibold text-ink">Deep dive briefing</h3>
          <div className="mt-2 min-w-0 max-w-prose space-y-2.5 text-sm leading-relaxed text-ink-2">
            {briefingParagraphs.map((paragraph) => (
              <p key={paragraph.key} className="whitespace-pre-wrap break-words text-pretty">
                {paragraph.text}
              </p>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// The sustainable-wake gate (proposal Track 1, Option 1A), shared by the
// edition and episode workflows. Workflow code: no I/O; the check itself is
// an activity the caller passes in.
import { SCHEDULED_START_TIME_ATTRIBUTE, type WakeWait } from '@newsroom/core';
import { ApplicationFailure, isCancellation, log, sleep, workflowInfo } from '@temporalio/workflow';
import type { WakeCheckResult } from '../power.ts';

/**
 * How long a run waits for a sustainable wake: the schedules' 12-hour
 * catch-up window, so a 06:30 run gives up at 18:30 at the latest and never
 * runs into (and, with overlap SKIP, suppresses) the next morning's run.
 */
export const WAKE_WAIT_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * The wall-clock instant the gate gives up at: the scheduled start time plus
 * the window for a schedule-started run (a retried attempt keeps the
 * attribute, so every attempt shares one deadline), otherwise this run's own
 * start (manual runs, and episode children, which carry no schedule
 * attributes). Reading workflow info issues no commands.
 */
export function wakeWaitDeadlineMs(): number {
  const info = workflowInfo();
  const scheduled = info.searchAttributes[SCHEDULED_START_TIME_ATTRIBUTE]?.[0];
  const anchorMs =
    scheduled instanceof Date
      ? scheduled.getTime()
      : typeof scheduled === 'string' && !Number.isNaN(Date.parse(scheduled))
        ? Date.parse(scheduled)
        : info.startTime.getTime();
  return anchorMs + WAKE_WAIT_WINDOW_MS;
}

/**
 * Waits on durable timers until `check` reports a sustainable wake, or fails
 * the run with a non-retryable `HostAsleep` once the deadline has passed.
 *
 * The bound is wall-clock (workflow time, deterministic), not a poll count:
 * while the lid is closed a timer only fires at the next DarkWake, about 15
 * minutes later whatever its duration (audit, 2026-12-11), so 144 five-minute
 * polls stretched to ~36 h. A check that fails outright (its retries
 * included) counts as "not yet": a DarkWake that ends while the check runs
 * times the activity out on the next wake, which is the host sleeping, not a
 * reason to fail the run. The check is always made before the deadline is
 * compared, so a host that is awake proceeds even when the window has passed.
 * `onWait` is told after every check that found the host not yet awake (a
 * state change for the caller's progress query; it must issue no commands).
 */
export async function waitForSustainableWake(
  check: () => Promise<WakeCheckResult>,
  options: { pollMs: number; label: string; deadlineMs?: number; onWait?: (wait: WakeWait) => void },
): Promise<void> {
  const deadlineMs = options.deadlineMs ?? wakeWaitDeadlineMs();
  let checks = 0;
  let last: string = 'unknown';
  let since: string | undefined;
  for (;;) {
    checks++;
    try {
      const wake = await check();
      if (wake.sustainable) return;
      last = wake.reason;
    } catch (err) {
      if (isCancellation(err)) throw err;
      last = 'check-failed';
      log.warn('The wake check failed; treating the host as not yet sustainably awake', { label: options.label });
    }
    since ??= new Date().toISOString();
    options.onWait?.({ since, checks, last, deadline: new Date(deadlineMs).toISOString() });
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      throw ApplicationFailure.nonRetryable(
        `${options.label}: the host was not sustainably awake by ${new Date(deadlineMs).toISOString()} (the 12-hour catch-up window); ${checks} checks, last: ${last}`,
        'HostAsleep',
      );
    }
    await sleep(Math.min(options.pollMs, remainingMs));
  }
}

// The morning check's loop (plan Next 4, "Dependable mornings"), with its I/O
// passed in so tests can drive it: look at the date, wait while the edition is
// still running (or, briefly, for a late catch-up run to start), then judge it
// once and notify at most once. The CLI is morning-check.ts.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DayStatus, ScheduleFacts } from '@newsroom/core/db';
import { morningProblems } from './status-format.ts';

export interface MorningLook {
  day: DayStatus;
  /** Set when Temporal did not answer; the day then rests on the database alone. */
  temporalError?: string;
  /** The daily schedule: null when Temporal answered and has none, undefined when unknown. */
  schedule?: ScheduleFacts | null;
  /** The edition time zone, for clock times in the verdict. */
  timeZone?: string;
}

export interface MorningNotification {
  title: string;
  subtitle: string;
  message: string;
}

export interface MorningDeps {
  /** The date's status now. */
  look: () => Promise<MorningLook>;
  notify: (notification: MorningNotification) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /** Milliseconds since the epoch. */
  now: () => number;
  log: (line: string) => void;
}

export interface MorningOptions {
  /** Fewer published stories than this is a bad morning. */
  minStories: number;
  /** How long to wait for a running edition to finish. */
  waitMinutes: number;
  /** How long to wait for a run that has not started yet (a catch-up after the Mac wakes). */
  graceMinutes: number;
  pollSeconds: number;
}

export interface MorningOutcome {
  day: DayStatus;
  problems: string[];
  notified: boolean;
}

/** Whether the check should look again before judging. */
function stillWaiting(look: MorningLook, waitedMs: number, options: MorningOptions): boolean {
  const { edition } = look.day;
  // A run still going, a published edition whose export has not finished, and a slot the
  // schedule still owes (the Mac slept through it, and the catch-up can start minutes or a
  // DarkWake later: 33 minutes on 2026-12-14) can all still change the verdict.
  const unsettled =
    edition.kind === 'running' ||
    (edition.kind === 'published' && edition.exportPending === true) ||
    (edition.kind === 'no-run' && edition.why === 'overdue');
  if (unsettled) return waitedMs < options.waitMinutes * 60_000;
  // No run and no owed slot: a catch-up that already fired may still be on its way into Temporal.
  const mayStart =
    edition.kind === 'no-run' && (edition.why === 'not-started' || edition.why === 'temporal-unavailable');
  return mayStart && waitedMs < options.graceMinutes * 60_000;
}

export async function checkMorning(deps: MorningDeps, options: MorningOptions): Promise<MorningOutcome> {
  const started = deps.now();
  let look = await deps.look();
  while (stillWaiting(look, deps.now() - started, options)) {
    const minutes = Math.round((deps.now() - started) / 60_000);
    deps.log(
      `${look.day.date}: ${look.day.edition.kind} after ${minutes} min; looking again in ${options.pollSeconds} s`,
    );
    await deps.sleep(options.pollSeconds * 1000);
    look = await deps.look();
  }
  const problems = morningProblems(look.day, options.minStories, look);
  if (problems.length === 0) {
    deps.log(`${look.day.date}: a good morning`);
    return { day: look.day, problems, notified: false };
  }
  const message = problems.join(' ');
  deps.log(`${look.day.date}: ${message}`);
  await deps.notify({ title: 'Cicada', subtitle: `Morning check, ${look.day.date}`, message });
  return { day: look.day, problems, notified: true };
}

const execFileAsync = promisify(execFile);

/**
 * Posts a macOS notification through AppleScript, which ships with macOS. The
 * text goes in as arguments, never inside the script, so no quoting can break
 * it. macOS shows it as coming from Script Editor; if nothing appears, allow
 * Script Editor's notifications in System Settings.
 */
export async function notifyMac({ title, subtitle, message }: MorningNotification): Promise<void> {
  await execFileAsync('/usr/bin/osascript', [
    '-e',
    'on run argv',
    '-e',
    'display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)',
    '-e',
    'end run',
    message,
    title,
    subtitle,
  ]);
}

// macOS laptop sleep & DarkWake coordination (Option 1A):
// 1. Detects closed-lid Clamshell Sleep (`AppleClamshellState = Yes` AND
//    `AppleClamshellCausesSleep = Yes` in IOPMrootDomain) so unattended DarkWake
//    bursts wait safely on a durable Temporal workflow timer instead of
//    clustering stories and starving timers. When the lid is open
//    (`AppleClamshellState = No`) — even undocked where `AppleClamshellCausesSleep`
//    remains `Yes` as a capability flag — or docked to an external display
//    (`AppleClamshellCausesSleep = No`), wake is sustainable.
// 2. Holds a reference-counted `caffeinate -i -w <pid>` assertion (plus a short
//    `caffeinate -u -t 5` wake-promotion pulse) while activities are executing,
//    with a 30s linger window between consecutive activities so an open-lid Mac
//    on Battery Power (`pmset sleep = 1`) never falls into Deep Idle mid-run.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface WakeCheckResult {
  sustainable: boolean;
  reason: 'awake' | 'clamshell-sleep' | 'non-darwin' | 'unknown';
}

/** Parses `ioreg -n IOPMrootDomain -r -d 1` output for sustainable wake capability. */
export function parseMacWakeState(ioregOutput: string): WakeCheckResult {
  const clamshellClosed = /"AppleClamshellState"\s*=\s*(Yes|No)/i.exec(ioregOutput);
  const causesSleep = /"AppleClamshellCausesSleep"\s*=\s*(Yes|No)/i.exec(ioregOutput);
  if (!clamshellClosed && !causesSleep) return { sustainable: true, reason: 'unknown' };
  if (clamshellClosed?.[1]?.toLowerCase() === 'no') return { sustainable: true, reason: 'awake' };
  if (causesSleep?.[1]?.toLowerCase() === 'no') return { sustainable: true, reason: 'awake' };
  if (clamshellClosed?.[1]?.toLowerCase() === 'yes' && causesSleep?.[1]?.toLowerCase() === 'yes') {
    return { sustainable: false, reason: 'clamshell-sleep' };
  }
  return { sustainable: true, reason: 'unknown' };
}

/**
 * Checks whether the host can stay awake long enough to run an edition/podcast.
 * Non-macOS hosts always return sustainable; unexpected `ioreg` errors fail open.
 */
export async function checkMacWakeSustainable(options?: {
  platform?: NodeJS.Platform;
  readIoreg?: () => Promise<string>;
}): Promise<WakeCheckResult> {
  const platform = options?.platform ?? process.platform;
  if (platform !== 'darwin') return { sustainable: true, reason: 'non-darwin' };
  const readIoreg =
    options?.readIoreg ??
    (async () => {
      const { stdout } = await execFileAsync('/usr/sbin/ioreg', ['-n', 'IOPMrootDomain', '-r', '-d', '1'], {
        timeout: 5_000,
      });
      return stdout;
    });
  try {
    return parseMacWakeState(await readIoreg());
  } catch {
    return { sustainable: true, reason: 'unknown' };
  }
}

export interface SleepLockHandle {
  kill(): void;
}

export interface SleepLockManager {
  acquire(): () => void;
  wrapActivities<T extends Record<string, (...args: never[]) => Promise<unknown>>>(activities: T): T;
  dispose(): void;
}

/**
 * Reference-counted `caffeinate` manager for the worker process. Keeps one
 * `caffeinate -i -w <pid>` child alive while any activity is running and for
 * `lingerMs` afterward (bridging brief gaps between consecutive Temporal
 * activities), then releases cleanly so battery idle sleep resumes when idle.
 */
export function createSleepLockManager(options?: {
  platform?: NodeJS.Platform;
  lingerMs?: number;
  pid?: number;
  promoteWake?: () => void;
  startHold?: (pid: number) => SleepLockHandle;
}): SleepLockManager {
  const platform = options?.platform ?? process.platform;
  const lingerMs = options?.lingerMs ?? 30_000;
  const pid = options?.pid ?? process.pid;

  if (platform !== 'darwin') {
    return {
      acquire: () => () => {},
      wrapActivities: (activities) => activities,
      dispose: () => {},
    };
  }

  const promoteWake =
    options?.promoteWake ??
    (() => {
      try {
        const child = spawn('/usr/bin/caffeinate', ['-u', '-t', '5'], { stdio: 'ignore' });
        child.on('error', () => {});
        child.unref();
      } catch {
        // Best-effort wake promotion; never fail an activity over caffeinate.
      }
    });

  const startHold =
    options?.startHold ??
    ((workerPid: number): SleepLockHandle => {
      let proc: ChildProcess | undefined;
      try {
        proc = spawn('/usr/bin/caffeinate', ['-i', '-w', String(workerPid)], { stdio: 'ignore' });
        proc.on('error', () => {});
        proc.unref();
      } catch {
        proc = undefined;
      }
      return {
        kill() {
          try {
            proc?.kill('SIGTERM');
          } catch {
            // Already exited.
          }
        },
      };
    });

  let active = 0;
  let hold: SleepLockHandle | undefined;
  let lingerTimer: ReturnType<typeof setTimeout> | undefined;

  const clearLinger = () => {
    if (lingerTimer !== undefined) {
      clearTimeout(lingerTimer);
      lingerTimer = undefined;
    }
  };

  const releaseNow = () => {
    clearLinger();
    if (hold) {
      hold.kill();
      hold = undefined;
    }
  };

  const acquire = (): (() => void) => {
    clearLinger();
    active++;
    if (!hold) {
      promoteWake();
      hold = startHold(pid);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
      if (active === 0 && hold) {
        clearLinger();
        lingerTimer = setTimeout(() => {
          lingerTimer = undefined;
          if (active === 0 && hold) {
            hold.kill();
            hold = undefined;
          }
        }, lingerMs);
        lingerTimer.unref?.();
      }
    };
  };

  const wrapActivities = <T extends Record<string, (...args: never[]) => Promise<unknown>>>(activities: T): T => {
    const wrapped: Record<string, (...args: never[]) => Promise<unknown>> = {};
    for (const [name, fn] of Object.entries(activities)) {
      wrapped[name] = async (...args: never[]) => {
        const release = acquire();
        try {
          return await fn(...args);
        } finally {
          release();
        }
      };
    }
    return wrapped as T;
  };

  return { acquire, wrapActivities, dispose: releaseNow };
}

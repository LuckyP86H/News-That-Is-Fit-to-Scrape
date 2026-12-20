import { describe, expect, test, vi } from 'vitest';
import { checkMacWakeSustainable, createSleepLockManager, parseMacWakeState } from '../src/power.ts';

describe('macOS wake sustainability & caffeinate sleep lock (Option 1A)', () => {
  test('parseMacWakeState distinguishes closed-lid clamshell DarkWake from open-lid and docked wake', () => {
    // Undocked closed-lid DarkWake: physical lid closed AND clamshell causes sleep.
    expect(parseMacWakeState('  "AppleClamshellState" = Yes\n  "AppleClamshellCausesSleep" = Yes\n')).toEqual({
      sustainable: false,
      reason: 'clamshell-sleep',
    });
    // Real Apple Silicon open-lid undocked MacBook: AppleClamshellState = No while AppleClamshellCausesSleep = Yes.
    expect(
      parseMacWakeState(
        '  "IOPMUserTriggeredFullWake" = Yes\n  "AppleClamshellState" = No\n  "AppleClamshellCausesSleep" = Yes\n',
      ),
    ).toEqual({
      sustainable: true,
      reason: 'awake',
    });
    expect(parseMacWakeState('  "AppleClamshellState" = No\n  "AppleClamshellCausesSleep" = No\n')).toEqual({
      sustainable: true,
      reason: 'awake',
    });
    // Closed lid docked to external display on AC sets AppleClamshellCausesSleep = No.
    expect(parseMacWakeState('  "AppleClamshellState" = Yes\n  "AppleClamshellCausesSleep" = No\n')).toEqual({
      sustainable: true,
      reason: 'awake',
    });
    expect(parseMacWakeState('unexpected ioreg output')).toEqual({ sustainable: true, reason: 'unknown' });
  });

  test('checkMacWakeSustainable bypasses non-darwin hosts and fails open if ioreg throws', async () => {
    await expect(checkMacWakeSustainable({ platform: 'linux' })).resolves.toEqual({
      sustainable: true,
      reason: 'non-darwin',
    });
    await expect(
      checkMacWakeSustainable({
        platform: 'darwin',
        readIoreg: async () => {
          throw new Error('ioreg unavailable');
        },
      }),
    ).resolves.toEqual({ sustainable: true, reason: 'unknown' });
  });

  test('createSleepLockManager reference-counts concurrent activities and lingers across inter-activity gaps', async () => {
    vi.useFakeTimers();
    try {
      let promotions = 0;
      let holdsStarted = 0;
      let holdsKilled = 0;
      const manager = createSleepLockManager({
        platform: 'darwin',
        lingerMs: 500,
        pid: 4242,
        promoteWake: () => {
          promotions++;
        },
        startHold: () => {
          holdsStarted++;
          return {
            kill() {
              holdsKilled++;
            },
          };
        },
      });

      const r1 = manager.acquire();
      const r2 = manager.acquire();
      expect(promotions).toBe(1);
      expect(holdsStarted).toBe(1);
      expect(holdsKilled).toBe(0);

      r1();
      vi.advanceTimersByTime(1_000);
      // Still held while r2 is active.
      expect(holdsKilled).toBe(0);

      r2();
      // Within the 500ms linger window, a third activity starts — must reuse the existing hold.
      vi.advanceTimersByTime(250);
      expect(holdsKilled).toBe(0);
      const r3 = manager.acquire();
      expect(holdsStarted).toBe(1);
      r3();

      vi.advanceTimersByTime(499);
      expect(holdsKilled).toBe(0);
      vi.advanceTimersByTime(2);
      expect(holdsKilled).toBe(1);

      manager.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

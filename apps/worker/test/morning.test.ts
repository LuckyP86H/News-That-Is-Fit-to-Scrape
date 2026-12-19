// The morning check's loop with fake looks, clock and notifier: a bad morning
// gives exactly one notification, a good one none, and a running edition is
// waited for before it is judged.
import { parseEditionDate } from '@newsroom/core';
import type { DayStatus } from '@newsroom/core/db';
import { describe, expect, test } from 'vitest';
import { checkMorning, type MorningLook, type MorningNotification, type MorningOptions } from '../src/morning.ts';

const OPTIONS: MorningOptions = { minStories: 10, waitMinutes: 150, graceMinutes: 10, pollSeconds: 60 };

function day(edition: DayStatus['edition'], rest: Partial<DayStatus> = {}): DayStatus {
  return {
    date: parseEditionDate('2026-12-01'),
    edition,
    podcasts: { en: { kind: 'none' }, zh: { kind: 'none' } },
    drops: [],
    spend: { textUsd: 0, speechUsd: 0, unpriced: [] },
    ...rest,
  };
}

const running = day({ kind: 'running', progress: { stage: 'summarizing', storiesDone: 4, storiesTotal: 18 } });

/** Runs the check over a sequence of looks (the last one repeats) on a fake clock. */
async function run(looks: MorningLook[], options: MorningOptions = OPTIONS) {
  const notifications: MorningNotification[] = [];
  let clock = Date.parse('2026-12-01T13:00:00Z');
  let i = 0;
  const outcome = await checkMorning(
    {
      look: async () => looks[Math.min(i++, looks.length - 1)] as MorningLook,
      notify: async (n) => {
        notifications.push(n);
      },
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
      log: () => {},
    },
    options,
  );
  return { outcome, notifications, looks: i };
}

describe('the morning check', () => {
  test('a synthetic bad morning (too few stories) gives exactly one notification', async () => {
    const { notifications, outcome } = await run([
      {
        day: day(
          { kind: 'published', stories: 4, clustered: 18 },
          { drops: [{ reason: 'summary-check-failed', storyIds: [1, 2, 3] }] },
        ),
      },
    ]);
    expect(notifications).toEqual([
      {
        title: 'Cicada',
        subtitle: 'Morning check, 2026-12-01',
        message: 'Only 4 stories published, fewer than 10 (dropped 3: summary check failed).',
      },
    ]);
    expect(outcome.notified).toBe(true);
  });

  test('a paused daily schedule gives one notification even after a good edition', async () => {
    const schedule = {
      paused: true,
      note: 'a synthetic reason',
      createdAt: new Date('2026-11-23T05:51:00Z'),
      recentActions: [],
      nextActionTimes: [],
      missedCatchupWindow: 0,
      skippedOverlap: 0,
    };
    const { notifications } = await run([{ day: day({ kind: 'published', stories: 15, clustered: 20 }), schedule }]);
    expect(notifications.map((n) => n.message)).toEqual([
      expect.stringMatching(/^The daily schedule is paused \("a synthetic reason"\)/),
    ]);
  });

  test('a failed run gives exactly one notification, with every problem in it', async () => {
    const { notifications } = await run([
      { day: day({ kind: 'failed', status: 'FAILED', message: 'a synthetic failure' }), temporalError: 'flaky' },
    ]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.message).toBe(
      'The edition run failed: a synthetic failure. Temporal is not answering: flaky.',
    );
  });

  test('a good morning gives none', async () => {
    const { notifications, outcome } = await run([{ day: day({ kind: 'published', stories: 15, clustered: 19 }) }]);
    expect(notifications).toEqual([]);
    expect(outcome.problems).toEqual([]);
  });

  test('a running edition is waited for, then judged once', async () => {
    const { notifications, looks } = await run([
      { day: running },
      { day: running },
      { day: day({ kind: 'published', stories: 6, clustered: 18 }) },
    ]);
    expect(looks).toBe(3);
    expect(notifications.map((n) => n.message)).toEqual(['Only 6 stories published, fewer than 10.']);
  });

  test('an edition still running at the end of the wait is a bad morning', async () => {
    const { notifications, looks } = await run([{ day: running }], { ...OPTIONS, waitMinutes: 5 });
    expect(looks).toBe(6); // at 0, 1, 2, 3, 4 and 5 minutes
    expect(notifications.map((n) => n.message)).toEqual([
      'The edition is still running (summarizing, 4 of 18 stories done).',
    ]);
  });

  test('a run that has not started gets a short grace for a catch-up, then counts as missing', async () => {
    const missing = await run([{ day: day({ kind: 'no-run', why: 'not-started' }) }]);
    expect(missing.looks).toBe(11);
    expect(missing.notifications.map((n) => n.message)).toEqual([
      'No edition today: the schedule did not start a run.',
    ]);

    const caughtUp = await run([
      { day: day({ kind: 'no-run', why: 'not-started' }) },
      { day: running },
      { day: day({ kind: 'published', stories: 12, clustered: 16 }) },
    ]);
    expect(caughtUp.notifications).toEqual([]);
  });

  test('a slot the schedule still owes is waited for as long as a running edition, not just the grace (2026-12-14)', async () => {
    const owed = day({ kind: 'no-run', why: 'overdue' });
    // The catch-up started 33 minutes after the first look on 2026-12-14: far past the 10-minute grace.
    const caughtUp = await run([
      ...Array.from({ length: 33 }, () => ({ day: owed })),
      { day: running },
      { day: day({ kind: 'published', stories: 3, clustered: 20 }) },
    ]);
    expect(caughtUp.looks).toBe(35);
    expect(caughtUp.notifications.map((n) => n.message)).toEqual(['Only 3 stories published, fewer than 10.']);

    const neverStarted = await run([{ day: owed }], { ...OPTIONS, waitMinutes: 5 });
    expect(neverStarted.looks).toBe(6);
    expect(neverStarted.notifications.map((n) => n.message)).toEqual([
      'No edition today: the schedule still has not started the catch-up run for the slot the Mac slept through.',
    ]);
  });

  test('a published edition is not judged while its export is pending', async () => {
    const exporting = day({ kind: 'published', stories: 20, clustered: 20, exportPending: true });
    const failed = await run([
      { day: exporting },
      { day: exporting },
      { day: day({ kind: 'published', stories: 20, clustered: 20, exportStatus: 'failed' }) },
    ]);
    expect(failed.looks).toBe(3);
    expect(failed.notifications.map((n) => n.message)).toEqual([
      'The web export failed, so readers cannot see the edition.',
    ]);

    const stuck = await run([{ day: exporting }], { ...OPTIONS, waitMinutes: 2 });
    expect(stuck.looks).toBe(3);
    expect(stuck.notifications.map((n) => n.message)).toEqual([
      'The web export has not finished, so readers may not see the edition yet.',
    ]);
  });

  test('a check before the slot or on an unscheduled weekend judges nothing without waiting', async () => {
    for (const why of ['not-due', 'not-scheduled'] as const) {
      const { notifications, looks } = await run([{ day: day({ kind: 'no-run', why }) }]);
      expect(looks).toBe(1);
      expect(notifications).toEqual([]);
    }
  });
});

// The words of `pnpm status` and of the morning check, from synthetic reports.
import { parseEditionDate } from '@newsroom/core';
import type { DayStatus, ScheduleFacts, StatusReport } from '@newsroom/core/db';
import { describe, expect, test } from 'vitest';
import {
  clip,
  clippedRetry,
  dayText,
  dropsText,
  formatStatus,
  monthText,
  morningProblems,
  usd,
} from '../src/status-format.ts';

const TZ = 'America/Toronto';
const NO_SPEND = { textUsd: 0, speechUsd: 0, unpriced: [] };
const NO_PODCAST = { en: { kind: 'none' }, zh: { kind: 'none' } } as const;

function day(date: string, rest: Partial<DayStatus> = {}): DayStatus {
  return {
    date: parseEditionDate(date),
    edition: { kind: 'no-run', why: 'before-schedule' },
    podcasts: { ...NO_PODCAST },
    drops: [],
    spend: NO_SPEND,
    ...rest,
  };
}

const ACTIVE: ScheduleFacts = {
  paused: false,
  createdAt: new Date('2026-11-23T05:51:00Z'),
  recentActions: [],
  nextActionTimes: [new Date('2026-12-01T11:30:00Z')],
  missedCatchupWindow: 0,
  skippedOverlap: 0,
};
const PAUSED: ScheduleFacts = { ...ACTIVE, paused: true, note: 'a synthetic reason' };

const published = (stories: number, clustered = 20) => ({ kind: 'published' as const, stories, clustered });

describe('pnpm status', () => {
  test('a day line: the edition, its drops, the podcasts and the spend', () => {
    const line = dayText(
      day('2026-11-30', {
        edition: published(13, 19),
        drops: [{ reason: 'summary-check-failed', storyIds: [1, 2, 3, 4, 5, 6] }],
        podcasts: {
          en: { kind: 'failed', reason: 'ScriptCheckFailed: synthetic' },
          zh: { kind: 'ready', durationSeconds: 499 },
        },
        spend: { textUsd: 0.6006, speechUsd: 0.2248, unpriced: [] },
      }),
      TZ,
    );
    expect(line).toBe(
      'published 13 of 19 stories · dropped 6: summary check failed · podcast en failed, zh ready 8:19 · text $0.60, speech $0.22',
    );
  });

  test('drops of several reasons are counted per reason', () => {
    expect(
      dropsText([
        { reason: 'summary-check-failed', storyIds: [1, 2] },
        { reason: 'failed', storyIds: [3] },
      ]),
    ).toBe('dropped 3: 2 summary check failed, 1 failed');
    expect(dropsText([])).toBe('');
  });

  test('(2026-12-29 story-520) each reason group says its most common cause', () => {
    expect(
      dropsText([
        { reason: 'summary-check-failed', storyIds: [1, 2], causes: [{ cause: 'summary failed…', storyIds: [1, 2] }] },
        {
          reason: 'failed',
          storyIds: [3, 520],
          causes: [
            { cause: 'summarizeStory: AI_APICallError: Synthetic provider error', storyIds: [520] },
            { cause: 'checkSummary: activity StartToClose timeout', storyIds: [3] },
          ],
        },
      ]),
    ).toBe(
      'dropped 4: 2 summary check failed (stories 1, 2: summary failed…), 2 failed (story 520: summarizeStory: AI_APICallError: Synthetic provider error; 1 other cause)',
    );
    expect(
      dropsText([{ reason: 'failed', storyIds: [4, 5], causes: [{ cause: `x${'y'.repeat(300)}`, storyIds: [4, 5] }] }]),
    ).toBe(`dropped 2: failed (stories 4, 5: x${'y'.repeat(158)}…)`);
  });

  test('a late scheduled start, a manual run, a failed export and unpriced tokens are all said', () => {
    const line = dayText(
      day('2026-11-24', {
        edition: { ...published(16, 20), exportStatus: 'failed' },
        run: { source: 'manual', workflowId: 'edition-2026-11-24' },
        lateStart: { scheduledAt: new Date('2026-11-24T11:30:00Z'), takenAt: new Date('2026-11-24T15:12:00Z') },
        spend: { textUsd: 0.004, speechUsd: 0, unpriced: [{ model: 'mystery-model', tokens: 12345 }] },
      }),
      TZ,
    );
    expect(line).toBe(
      'published 16 of 20 stories · web export FAILED · text <$0.01 + 12,345 mystery-model tokens unpriced, speech $0 · manual run · started 10:12 for its 06:30 slot',
    );
  });

  test('the whole report: header, quiet days joined, failure details, footer', () => {
    const report: StatusReport = {
      from: parseEditionDate('2026-11-20'),
      to: parseEditionDate('2026-11-26'),
      timeZone: TZ,
      temporalAsked: true,
      schedule: {
        paused: false,
        createdAt: new Date('2026-11-23T05:51:00Z'),
        recentActions: [],
        nextActionTimes: [new Date('2026-11-27T11:30:00Z')],
        missedCatchupWindow: 1,
        skippedOverlap: 0,
      },
      days: [
        day('2026-11-26', { edition: { kind: 'no-run', why: 'not-due' } }),
        day('2026-11-25', {
          edition: { kind: 'failed', status: 'FAILED', message: 'activity failed:\n  a synthetic cause' },
        }),
        day('2026-11-24', { edition: { kind: 'failed' } }),
        day('2026-11-23', { edition: { kind: 'no-run', why: 'not-started' } }),
        day('2026-11-22'),
        day('2026-11-21'),
        day('2026-11-20'),
      ],
    };
    expect(formatStatus(report).split('\n')).toEqual([
      'Cicada status, 2026-11-20 to 2026-11-26 (America/Toronto)',
      'Schedule: active, next run 2026-11-27 06:30; 1 missed past the catch-up window, 0 skipped for overlap',
      '',
      '2026-11-26  not due yet',
      '2026-11-25  run failed',
      '            edition: activity failed: a synthetic cause',
      '2026-11-24  run ended without an edition (its details have expired from Temporal)',
      '2026-11-23  no run: the schedule never started it (the Mac off or asleep past the catch-up window, or the schedule paused then)',
      '2026-11-20 to 2026-11-22  no run: before the daily schedule existed (3 days)',
      '',
      'Spend is an estimate: text at the list prices in config/newsroom.json, speech as recorded against the monthly cap.',
    ]);
  });

  test('says when Temporal could not be asked', () => {
    const text = formatStatus({
      from: parseEditionDate('2026-11-26'),
      to: parseEditionDate('2026-11-26'),
      timeZone: TZ,
      temporalAsked: true,
      temporalError: 'cannot connect: Failed to connect before the deadline',
      days: [day('2026-11-26', { edition: { kind: 'no-run', why: 'temporal-unavailable' } })],
    });
    expect(text).toContain(
      'Temporal: cannot connect: Failed to connect before the deadline. What only Temporal knows is missing below.',
    );
    expect(text).toContain('2026-11-26  no edition, and Temporal could not be asked whether it ran');
    expect(text).not.toContain('Schedule:');
  });

  test('a paused or missing daily schedule is a fault at the top of the report', () => {
    const report = (schedule: ScheduleFacts | undefined): StatusReport => ({
      from: parseEditionDate('2026-11-30'),
      to: parseEditionDate('2026-11-30'),
      timeZone: TZ,
      temporalAsked: true,
      ...(schedule ? { schedule } : {}),
      days: [day('2026-11-30', { edition: { kind: 'no-run', why: schedule ? 'paused' : 'no-schedule' } })],
    });
    const paused = formatStatus(report(PAUSED)).split('\n');
    expect(paused[1]).toMatch(/^Schedule: PAUSED \(a synthetic reason\), next run/);
    expect(paused[2]).toBe(
      'FAULT: The daily schedule is paused ("a synthetic reason"), so no edition will run, and a missed day cannot be rebuilt. Resume it: temporal schedule toggle --schedule-id daily-edition --unpause.',
    );
    const none = formatStatus(report(undefined)).split('\n');
    expect(none.slice(1, 3)).toEqual([
      'Schedule: none.',
      'FAULT: There is no daily schedule, so no edition will run (pnpm schedule:upsert creates it).',
    ]);
    expect(formatStatus(report(ACTIVE))).not.toContain('FAULT');
  });

  test('the month line puts text spend beside speech and the speech cap, above the footer', () => {
    const month = {
      month: '2026-12',
      textUsd: 0.093,
      speechUsd: 0.29,
      unpriced: [{ model: 'mystery-model', tokens: 1200 }],
    };
    expect(monthText(month, 5)).toBe(
      'This month (2026-12, UTC): text $0.09 + 1,200 mystery-model tokens unpriced, speech $0.29 of the $5 speech cap.',
    );
    const lines = formatStatus(
      {
        from: parseEditionDate('2026-12-02'),
        to: parseEditionDate('2026-12-02'),
        timeZone: TZ,
        days: [],
        temporalAsked: false,
      },
      { month, speechCapUsd: 5 },
    ).split('\n');
    expect(lines.at(-2)).toMatch(/^This month \(2026-12, UTC\)/);
    expect(lines.at(-1)).toMatch(/^Spend is an estimate/);
  });

  test('money and clipped text', () => {
    expect([usd(0), usd(0.004), usd(0.2248), usd(12)]).toEqual(['$0', '<$0.01', '$0.22', '$12.00']);
    expect(clip('a\n  b   c', 10)).toBe('a b c');
    expect(clip('abcdefghijkl', 5)).toBe('abcd…');
  });
});

describe('what makes a bad morning', () => {
  test('a published edition with enough stories is a good morning', () => {
    expect(morningProblems(day('2026-11-30', { edition: published(10) }), 10)).toEqual([]);
  });

  test('too few stories, with what was dropped', () => {
    expect(
      morningProblems(
        day('2026-11-30', {
          edition: published(4, 18),
          drops: [{ reason: 'summary-check-failed', storyIds: [1, 2, 3] }],
        }),
        10,
      ),
    ).toEqual(['Only 4 stories published, fewer than 10 (dropped 3: summary check failed).']);
  });

  test('a failed run, a stuck draft, a failed export and a missing run are bad', () => {
    const problems = (edition: DayStatus['edition']) => morningProblems(day('2026-11-30', { edition }), 10);
    expect(problems({ kind: 'failed', status: 'FAILED', message: 'a synthetic failure' })).toEqual([
      'The edition run failed: a synthetic failure.',
    ]);
    expect(problems({ kind: 'failed' })).toEqual(['The edition run failed.']);
    expect(problems({ kind: 'draft', clustered: 9 })).toEqual(['The edition was rendered but never published.']);
    expect(problems({ ...published(15), exportStatus: 'failed' })).toEqual([
      'The web export failed, so readers cannot see the edition.',
    ]);
    expect(problems({ kind: 'no-run', why: 'not-started' })).toEqual([
      'No edition today: the schedule did not start a run.',
    ]);
    expect(problems({ kind: 'running' })).toEqual(['The edition run is stuck: no worker answered.']);
  });

  test('a run waiting at the wake gate (2026-12-15 shape: lid closed at 06:30) says so instead of "starting, 0 of 0"', () => {
    const waiting: DayStatus['edition'] = {
      kind: 'running',
      progress: {
        stage: 'waiting-for-wake',
        storiesDone: 0,
        storiesTotal: 0,
        wakeWait: {
          since: '2026-11-30T11:30:04Z',
          checks: 3,
          last: 'clamshell-sleep',
          deadline: '2026-11-30T23:30:00Z',
        },
      },
    };
    expect(dayText(day('2026-11-30', { edition: waiting }), TZ)).toBe(
      'waiting for the Mac to wake since 06:30 (lid closed; 3 checks; gives up at 18:30)',
    );
    expect(morningProblems(day('2026-11-30', { edition: waiting }), 10)).toEqual([
      'The edition is waiting for the Mac to wake (the lid was closed): keep the lid open, or connect power and a display, and it runs within minutes.',
    ]);
  });

  test('a slot the schedule still owes and a pending export are said as such', () => {
    expect(dayText(day('2026-12-14', { edition: { kind: 'no-run', why: 'overdue' } }), TZ)).toBe(
      'no run yet: the slot has passed and the schedule still owes its catch-up run (the Mac was asleep)',
    );
    expect(morningProblems(day('2026-12-14', { edition: { kind: 'no-run', why: 'overdue' } }), 10)).toEqual([
      'No edition today: the schedule still has not started the catch-up run for the slot the Mac slept through.',
    ]);
    const exporting = day('2026-12-16', { edition: { ...published(20, 20), exportPending: true } });
    expect(dayText(exporting, TZ)).toBe('published 20 of 20 stories · web export pending');
    expect(morningProblems(exporting, 10)).toEqual([
      'The web export has not finished, so readers may not see the edition yet.',
    ]);
  });

  test('a rejected edition, a run not yet due, and an unscheduled weekend are not judged', () => {
    const problems = (edition: DayStatus['edition']) => morningProblems(day('2026-11-30', { edition }), 10);
    expect(problems({ kind: 'rejected', reason: 'Rejected from the console', clustered: 12 })).toEqual([]);
    expect(problems({ kind: 'no-run', why: 'not-due' })).toEqual([]);
    expect(problems({ kind: 'no-run', why: 'not-scheduled' })).toEqual([]);
    expect(dayText(day('2026-11-28', { edition: { kind: 'no-run', why: 'not-scheduled' } }), TZ)).toBe(
      'no edition scheduled (weekend)',
    );
  });

  test('a paused or missing daily schedule is a problem even on a good morning', () => {
    const good = day('2026-11-30', { edition: published(15) });
    expect(morningProblems(good, 10, { schedule: ACTIVE })).toEqual([]);
    expect(morningProblems(good, 10, { schedule: PAUSED })).toEqual([
      'The daily schedule is paused ("a synthetic reason"), so no edition will run, and a missed day cannot be rebuilt. Resume it: temporal schedule toggle --schedule-id daily-edition --unpause.',
    ]);
    expect(morningProblems(good, 10, { schedule: null })).toEqual([
      'There is no daily schedule, so no edition will run (pnpm schedule:upsert creates it).',
    ]);
    // Paused before the slot: the missing edition and its cause, once each.
    const missed = day('2026-11-30', { edition: { kind: 'no-run', why: 'paused' } });
    expect(morningProblems(missed, 10, { schedule: PAUSED })).toEqual([
      'No edition today.',
      expect.stringMatching(/^The daily schedule is paused/),
    ]);
  });

  test('Temporal not answering is a problem even on a good morning', () => {
    expect(
      morningProblems(day('2026-11-30', { edition: published(15) }), 10, {
        temporalError: 'cannot connect: refused',
      }),
    ).toEqual(['Temporal is not answering: cannot connect: refused.']);
  });
});

describe('a run waiting out its retry backoff (2026-12-20 sandbox: status and the morning check called it stuck)', () => {
  const retrying: DayStatus['edition'] = {
    kind: 'running',
    retry: {
      at: '2026-11-30T11:52:00Z',
      attempt: 2,
      message: 'Edition 2026-11-30: only 0 of 20 stories passed (minimum 5); rolled back for retry',
    },
  };

  test('pnpm status names the next attempt, its local start time and why the last one failed', () => {
    expect(dayText(day('2026-11-30', { edition: retrying }), TZ)).toBe(
      'retrying: attempt 2 starts at 06:52; the last attempt failed: Edition 2026-11-30: only 0 of 20 stories passed (minimum 5); rolled back for retry',
    );
    expect(dayText(day('2026-11-30', { edition: { kind: 'running', retry: {} } }), TZ)).toBe(
      'retrying: the next attempt starts shortly; the last attempt failed',
    );
  });

  test('the morning verdict says the run is retrying, never that no worker answered', () => {
    const problems = morningProblems(day('2026-11-30', { edition: retrying }), 10, { timeZone: TZ });
    expect(problems).toEqual([
      'The edition run is retrying: attempt 2 starts at 06:52; the last attempt failed: Edition 2026-11-30: only 0 of 20 stories passed (minimum 5); rolled back for retry.',
    ]);
    expect(problems.join(' ')).not.toMatch(/no worker/);
  });

  test('clippedRetry flattens and bounds the failure message for one-line surfaces', () => {
    const long = { attempt: 2, message: `first line\n${'x'.repeat(300)}` };
    const clipped = clippedRetry(long, 200);
    expect(clipped.attempt).toBe(2);
    expect(clipped.message).toHaveLength(200);
    expect(clipped.message).not.toMatch(/\n/);
    expect(clipped.message?.endsWith('…')).toBe(true);
    expect(clippedRetry({ attempt: 2 }, 200)).toEqual({ attempt: 2 });
  });
});

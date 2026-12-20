// The morning check end to end over the audit's mornings (2026-12-14, -15,
// -17, -18) and the run shapes PR #67 adds (schedule retry after
// InsufficientStories, HostAsleep): the real dailyStatus and
// checkMorning, a fake Temporal whose answers change with a fake clock, and a
// Mac that sleeps between looks (a timer that comes due while it sleeps fires
// at the next wake). Runs, stories and workflow IDs are synthetic. This file
// is the gate for the recurring post-wake misjudgments: "a good morning" on
// 2026-12-14 and -15, and a premature "did not start a run" or "good morning"
// while the schedule still owed the slot or the export was still going.
import { type DailyEditionResult, type EditionProgress, parseEditionDate } from '@newsroom/core';
import {
  dailyStatus,
  type EditionRunFacts,
  openDb,
  type RunLookup,
  type ScheduleFacts,
  schema,
} from '@newsroom/core/db';
import { describe, expect, test } from 'vitest';
import { checkMorning, type MorningOptions } from '../src/morning.ts';

const TZ = 'America/Toronto';
const OPTIONS: MorningOptions = { minStories: 10, waitMinutes: 150, graceMinutes: 10, pollSeconds: 60 };

/** What Temporal and the database say from one instant on. */
interface Phase {
  from: string;
  schedule: ScheduleFacts;
  /** The run Temporal holds for the date. */
  run?: EditionRunFacts;
  /** Visibility has not indexed the run yet: only a describe by its workflow ID finds it. */
  lagging?: boolean;
  edition?: { status: 'draft' | 'published'; stories: number; clustered: number };
}

const slot = (date: string) => new Date(`${date}T11:30:00Z`); // 06:30 EST
const scheduledId = (date: string) => `daily-edition-workflow-${date}T11:30:00Z`;
const action = (date: string, takenAt: string) => ({
  scheduledAt: slot(date),
  takenAt: new Date(takenAt),
  workflowId: scheduledId(date),
});

function schedule(overrides: Partial<ScheduleFacts>): ScheduleFacts {
  return {
    paused: false,
    createdAt: new Date('2026-11-23T05:51:00Z'),
    recentActions: [],
    nextActionTimes: [],
    missedCatchupWindow: 0,
    skippedOverlap: 0,
    ...overrides,
  };
}

function progress(date: string, stage: EditionProgress['stage'], done: number, total: number): EditionProgress {
  return { editionDate: date, stage, missingSources: [], storiesDone: done, storiesTotal: total, droppedStories: [] };
}

function result(date: string, stories: number, total: number, extra: Partial<DailyEditionResult> = {}) {
  const dropped = Array.from({ length: total - stories }, (_, i) => ({ storyId: 900 + i, reason: 'failed' as const }));
  return {
    editionDate: date,
    stage: 'published' as const,
    missingSources: [],
    storiesDone: stories,
    storiesTotal: total,
    storyCount: stories,
    droppedStories: dropped,
    exportStatus: 'exported' as const,
    ...extra,
  };
}

/** Runs one morning check over a timeline; `asleep` lists [from, to) spans when the Mac is asleep. */
async function morning(date: string, start: string, phases: Phase[], asleep: [string, string][] = []) {
  const editionDate = parseEditionDate(date);
  let clock = Date.parse(start);
  const phaseNow = () => {
    const phase = phases.filter((p) => Date.parse(p.from) <= clock).at(-1);
    if (!phase) throw new Error(`no phase at ${new Date(clock).toISOString()}`);
    return phase;
  };
  const notifications: string[] = [];
  const looks: string[] = [];
  const outcome = await checkMorning(
    {
      look: async () => {
        const phase = phaseNow();
        looks.push(new Date(clock).toISOString());
        const db = openDb(':memory:');
        if (phase.edition) {
          const { status, stories, clustered } = phase.edition;
          db.insert(schema.editions).values({ date, status, storyCount: stories }).run();
          for (let id = 1; id <= clustered; id++) {
            db.insert(schema.stories)
              .values({ id, editionDate: date, headline: `Synthetic story ${id}` })
              .run();
            if (id > stories) continue;
            db.insert(schema.summaries)
              .values({
                storyId: id,
                promptVersion: 'v3',
                headlineEn: `Headline ${id}`,
                summaryEn: 'A synthetic summary.',
                headlineZh: `标题 ${id}`,
                summaryZh: '合成摘要。',
                model: 'local-model',
              })
              .run();
          }
        }
        const runs: RunLookup = {
          editionRun: async (_date, fallbackScheduledWorkflowId) => {
            if (!phase.run) return undefined;
            if (phase.lagging && fallbackScheduledWorkflowId !== phase.run.workflowId) return undefined;
            return phase.run;
          },
          episodeRun: async () => undefined,
          schedule: async () => phase.schedule,
        };
        const report = await dailyStatus({
          db,
          from: editionDate,
          to: editionDate,
          timeZone: TZ,
          prices: {},
          runs,
          now: new Date(clock),
        });
        db.$client.close();
        const day = report.days[0];
        if (!day) throw new Error('no day');
        return { day, schedule: report.schedule ?? null };
      },
      notify: async (n) => {
        notifications.push(n.message);
      },
      sleep: async (ms) => {
        clock += ms;
        for (const [from, to] of asleep) {
          if (clock >= Date.parse(from) && clock < Date.parse(to)) clock = Date.parse(to);
        }
      },
      now: () => clock,
      log: () => {},
    },
    OPTIONS,
  );
  return { outcome, notifications, looks, judgedAt: new Date(clock).toISOString() };
}

describe('the audit mornings, end to end', () => {
  test('2026-12-14: the check woke in a DarkWake 33 minutes before the catch-up; the 3-story edition is what it reports', async () => {
    const date = '2026-12-14';
    const owed = schedule({
      recentActions: [action('2026-12-11', '2026-12-11T11:30:01Z')],
      nextActionTimes: [slot('2026-12-14'), slot('2026-12-15')],
    });
    const started = schedule({
      recentActions: [action('2026-12-11', '2026-12-11T11:30:01Z'), action(date, '2026-12-14T13:39:36Z')],
      nextActionTimes: [slot('2026-12-15'), slot('2026-12-16')],
    });
    const run = { workflowId: scheduledId(date), source: 'scheduled' as const };
    const { notifications } = await morning(
      date,
      '2026-12-14T13:06:21Z',
      [
        { from: '2026-12-14T11:00:00Z', schedule: owed },
        {
          from: '2026-12-14T13:39:36Z',
          schedule: started,
          run: { ...run, state: 'running', progress: progress(date, 'summarizing', 0, 20) },
        },
        {
          from: '2026-12-14T14:55:56Z',
          schedule: started,
          run: { ...run, state: 'completed', result: result(date, 3, 20) },
          edition: { status: 'published', stories: 3, clustered: 20 },
        },
      ],
      // DarkWake bursts of ~20 s every ~15 min, then asleep until 09:55:56 EST.
      [
        ['2026-12-14T13:06:41Z', '2026-12-14T13:21:00Z'],
        ['2026-12-14T13:21:20Z', '2026-12-14T13:36:00Z'],
        ['2026-12-14T13:36:20Z', '2026-12-14T13:39:30Z'],
        ['2026-12-14T13:40:30Z', '2026-12-14T14:55:56Z'],
      ],
    );
    expect(notifications).toEqual(['Only 3 stories published, fewer than 10 (dropped 17: failed).']);
  });

  test('2026-12-15: the check ran 161 ms before the overdue catch-up, and Visibility lagged behind the new run', async () => {
    const date = '2026-12-15';
    const owed = schedule({
      recentActions: [action('2026-12-14', '2026-12-14T13:39:36Z')],
      nextActionTimes: [slot('2026-12-15'), slot('2026-12-16')],
    });
    const started = schedule({
      recentActions: [action('2026-12-14', '2026-12-14T13:39:36Z'), action(date, '2026-12-15T13:01:16.965Z')],
      nextActionTimes: [slot('2026-12-16'), slot('2026-12-17')],
    });
    const run = { workflowId: scheduledId(date), source: 'scheduled' as const };
    const running = { ...run, state: 'running' as const, progress: progress(date, 'fetching', 0, 0) };
    const { notifications, looks } = await morning(
      date,
      '2026-12-15T13:01:16.804Z',
      [
        { from: '2026-12-15T11:00:00Z', schedule: owed },
        { from: '2026-12-15T13:01:16.965Z', schedule: started, run: running, lagging: true },
        { from: '2026-12-15T13:04:00Z', schedule: started, run: running },
        {
          from: '2026-12-15T14:31:00Z',
          schedule: started,
          run: { ...run, state: 'completed', result: result(date, 0, 20) },
          edition: { status: 'published', stories: 0, clustered: 20 },
        },
      ],
      [['2026-12-15T13:05:00Z', '2026-12-15T14:31:30Z']],
    );
    expect(looks.length).toBeGreaterThan(2);
    expect(notifications).toEqual(['Only 0 stories published, fewer than 10 (dropped 20: failed).']);
  });

  test('2026-12-17: the run had already published 0 stories when the check ran', async () => {
    const date = '2026-12-17';
    const done = schedule({
      recentActions: [action(date, '2026-12-17T11:30:00Z')],
      nextActionTimes: [slot('2026-12-18')],
    });
    const { notifications } = await morning(date, '2026-12-17T13:10:51Z', [
      {
        from: '2026-12-17T12:59:09Z',
        schedule: done,
        run: { workflowId: scheduledId(date), source: 'scheduled', state: 'completed', result: result(date, 0, 20) },
        edition: { status: 'published', stories: 0, clustered: 20 },
      },
    ]);
    expect(notifications).toEqual(['Only 0 stories published, fewer than 10 (dropped 20: failed).']);
  });

  test('2026-12-18: lid open on battery, DarkWakes stretch the run past 10:00 EST; the 0-story edition is reported', async () => {
    const date = '2026-12-18';
    const fired = schedule({
      recentActions: [action(date, '2026-12-18T12:51:30Z')],
      nextActionTimes: [slot('2026-12-21')],
    });
    const run = { workflowId: scheduledId(date), source: 'scheduled' as const };
    const { notifications } = await morning(
      date,
      '2026-12-18T13:00:05Z',
      [
        {
          from: '2026-12-18T12:51:30Z',
          schedule: fired,
          run: { ...run, state: 'running', progress: progress(date, 'fetching', 0, 0) },
        },
        {
          from: '2026-12-18T14:07:54Z',
          schedule: fired,
          run: { ...run, state: 'running', progress: progress(date, 'summarizing', 0, 20) },
        },
        {
          from: '2026-12-18T15:11:33Z',
          schedule: fired,
          run: { ...run, state: 'completed', result: result(date, 0, 20) },
          edition: { status: 'published', stories: 0, clustered: 20 },
        },
      ],
      [
        ['2026-12-18T13:00:30Z', '2026-12-18T14:07:54Z'],
        ['2026-12-18T14:08:30Z', '2026-12-18T15:26:00Z'],
      ],
    );
    expect(notifications).toEqual(['Only 0 stories published, fewer than 10 (dropped 20: failed).']);
  });
});

describe('PR #67 run shapes, end to end', () => {
  test('InsufficientStories, retried by the schedule after 2 minutes, then rolled back again: the real reason is notified', async () => {
    const date = '2026-12-15';
    const fired = schedule({
      recentActions: [action(date, '2026-12-15T11:30:01Z')],
      nextActionTimes: [slot('2026-12-16')],
    });
    const run = { workflowId: scheduledId(date), source: 'scheduled' as const };
    const message = `Edition ${date}: only 3 of 20 stories passed (minimum 5); rolled back for retry`;
    const { notifications, looks } = await morning(date, '2026-12-15T13:00:00Z', [
      {
        from: '2026-12-15T11:30:01Z',
        schedule: fired,
        run: { ...run, state: 'running', progress: progress(date, 'summarizing', 3, 20) },
      },
      // Attempt 1 failed: describe(workflowId) returns attempt 2 in its backoff, whose progress query fails.
      { from: '2026-12-15T13:10:00Z', schedule: fired, run: { ...run, state: 'running' } },
      {
        from: '2026-12-15T13:12:00Z',
        schedule: fired,
        run: { ...run, state: 'running', progress: progress(date, 'fetching', 0, 0) },
      },
      { from: '2026-12-15T13:50:00Z', schedule: fired, run: { ...run, state: 'ended', status: 'FAILED', message } },
    ]);
    expect(looks.length).toBeGreaterThan(40);
    expect(notifications).toEqual([`The edition run failed: ${message}.`]);
  });

  test('HostAsleep (non-retryable) is notified with its reason', async () => {
    const date = '2026-12-15';
    const fired = schedule({
      recentActions: [action(date, '2026-12-15T11:31:00Z')],
      nextActionTimes: [slot('2026-12-16')],
    });
    const message = `Edition ${date}: host remained in clamshell sleep across the 12-hour catch-up window`;
    const { notifications } = await morning(date, '2026-12-15T23:40:00Z', [
      {
        from: '2026-12-15T23:31:00Z',
        schedule: fired,
        run: { workflowId: scheduledId(date), source: 'scheduled', state: 'ended', status: 'FAILED', message },
      },
    ]);
    expect(notifications).toEqual([`The edition run failed: ${message}.`]);
  });

  test('published but still exporting: the check waits for the export instead of calling it a good morning', async () => {
    const date = '2026-12-16';
    const fired = schedule({
      recentActions: [action(date, '2026-12-16T12:45:20Z')],
      nextActionTimes: [slot('2026-12-17')],
    });
    const run = { workflowId: scheduledId(date), source: 'scheduled' as const };
    const { notifications } = await morning(date, '2026-12-16T13:00:00Z', [
      {
        from: '2026-12-16T12:45:20Z',
        schedule: fired,
        run: { ...run, state: 'running', progress: progress(date, 'summarizing', 12, 20) },
      },
      {
        from: '2026-12-16T13:01:30Z',
        schedule: fired,
        run: { ...run, state: 'running', progress: progress(date, 'published', 20, 20) },
        edition: { status: 'published', stories: 20, clustered: 20 },
      },
      {
        from: '2026-12-16T13:08:00Z',
        schedule: fired,
        run: { ...run, state: 'completed', result: result(date, 20, 20, { exportStatus: 'failed' }) },
        edition: { status: 'published', stories: 20, clustered: 20 },
      },
    ]);
    expect(notifications).toEqual(['The web export failed, so readers cannot see the edition.']);
  });
});

import { type ScheduleDescription, ScheduleOverlapPolicy } from '@temporalio/client';
import { describe, expect, test } from 'vitest';
import {
  DAILY_SCHEDULE_ID,
  dailyEditionScheduleOptions,
  EDITION_TIME_ZONE,
  podcastLanguagesFromEnv,
  scheduleDrift,
  scheduleDriftWarning,
  WEEKLY_EPISODE_SCHEDULE_ID,
  weeklyEpisodeScheduleOptions,
} from '../src/schedule.ts';

describe('dailyEditionScheduleOptions (Step 6)', () => {
  test('pins the plan choices: Mon–Fri 06:30 America/Toronto, SKIP, 12-hour catch-up', () => {
    const options = dailyEditionScheduleOptions();
    expect(options.scheduleId).toBe(DAILY_SCHEDULE_ID);
    expect(options.scheduleId).toBe('daily-edition');
    expect(options.spec).toEqual({
      calendars: [{ dayOfWeek: { start: 'MONDAY', end: 'FRIDAY' }, hour: 6, minute: 30 }],
      timezone: 'America/Toronto',
    });
    expect(EDITION_TIME_ZONE).toBe('America/Toronto');
    expect(options.policies).toEqual({
      overlap: ScheduleOverlapPolicy.SKIP,
      catchupWindow: '12 hours',
    });
  });

  test('starts the edition workflow unattended: no date, approval auto', () => {
    const options = dailyEditionScheduleOptions();
    expect(options.action.type).toBe('startWorkflow');
    if (options.action.type !== 'startWorkflow') throw new Error('expected a startWorkflow action');
    expect(options.action.workflowType).toBe('dailyEditionWorkflow');
    expect(options.action.taskQueue).toBe('newsroom');
    // No editionDate: the workflow dates itself from the scheduled start
    // time. Approval 'auto': an unattended morning run never waits for a
    // human before publishing.
    expect(options.action.args).toEqual([{ approval: 'auto' }]);
  });
});

describe('weeklyEpisodeScheduleOptions (plan Next 3)', () => {
  test('Saturday 08:00 Toronto, after the 06:30 edition, starting the weekly workflow in the asked languages', () => {
    const options = weeklyEpisodeScheduleOptions(['en']);
    expect(options.scheduleId).toBe(WEEKLY_EPISODE_SCHEDULE_ID);
    expect(options.spec).toEqual({
      calendars: [{ dayOfWeek: 'SATURDAY', hour: 8, minute: 0 }],
      timezone: EDITION_TIME_ZONE,
    });
    expect(options.action).toMatchObject({ workflowType: 'weeklyEpisodeWorkflow', args: [{ languages: ['en'] }] });
    expect(options.policies).toMatchObject({ catchupWindow: '12 hours' });
  });

  test('the daily schedule starts no episodes unless languages are passed', () => {
    expect(dailyEditionScheduleOptions().action).toMatchObject({ args: [{ approval: 'auto' }] });
    expect(JSON.stringify(dailyEditionScheduleOptions().action)).not.toContain('podcastLanguages');
  });

  test('podcastLanguagesFromEnv defaults to English, is case-insensitive, accepts none, and rejects mixed none', () => {
    expect(podcastLanguagesFromEnv(undefined)).toEqual(['en']);
    expect(podcastLanguagesFromEnv('none')).toEqual([]);
    expect(podcastLanguagesFromEnv('None')).toEqual([]);
    expect(podcastLanguagesFromEnv('')).toEqual([]);
    expect(podcastLanguagesFromEnv('EN')).toEqual(['en']);
    expect(podcastLanguagesFromEnv('zh,EN')).toEqual(['en', 'zh']);
    expect(() => podcastLanguagesFromEnv('en,none')).toThrow(/"none" cannot be combined/);
    expect(() => podcastLanguagesFromEnv('none,en')).toThrow(/"none" cannot be combined/);
    expect(() => podcastLanguagesFromEnv('none,none')).toThrow(/"none" cannot be combined/);
    expect(() => podcastLanguagesFromEnv('fr')).toThrow(/unknown language "fr"/);
  });
});

/** The daily schedule as the server describes it after `pnpm schedule:upsert` (recorded on the dev server). */
function describedDaily(): ScheduleDescription {
  const range = <T>(start: T, end: T = start) => [{ start, end, step: 1 }];
  return {
    scheduleId: DAILY_SCHEDULE_ID,
    spec: {
      calendars: [
        {
          second: range(0),
          minute: range(30),
          hour: range(6),
          dayOfMonth: range(1, 31),
          month: range('JANUARY', 'DECEMBER'),
          year: [],
          dayOfWeek: range('MONDAY', 'FRIDAY'),
          comment: '',
        },
      ],
      intervals: [],
      skip: [],
      timezone: 'America/Toronto',
    },
    action: {
      type: 'startWorkflow',
      workflowId: 'daily-edition-workflow',
      workflowType: 'dailyEditionWorkflow',
      taskQueue: 'newsroom',
      args: [{ approval: 'auto' }],
      retry: {
        backoffCoefficient: 2,
        maximumAttempts: 2,
        initialInterval: 120000,
        nonRetryableErrorTypes: ['InvalidDailyEditionInput', 'HostAsleep'],
      },
    },
    policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: 43200000, pauseOnFailure: false },
    state: { paused: false, note: '' },
  } as unknown as ScheduleDescription;
}

describe('scheduleDrift (recurring: a deploy skipped pnpm schedule:upsert)', () => {
  test('the schedule the upsert writes reads back as no drift', () => {
    expect(scheduleDrift(describedDaily(), dailyEditionScheduleOptions())).toEqual([]);
    expect(scheduleDriftWarning([])).toBeUndefined();
  });

  test('(PR #67 deploy: a worker restart leaves the schedule without its retry policy) the missing policy is named', () => {
    const live = describedDaily();
    if (live.action.type === 'startWorkflow') live.action.retry = undefined;
    const drift = scheduleDrift(live, dailyEditionScheduleOptions());
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatch(/^retry policy: live none, code \{"initialIntervalMs":120000,/);
    expect(scheduleDriftWarning(drift)).toContain('Run pnpm schedule:upsert');
  });

  test('a changed time, time zone, catch-up window, overlap or input is each named', () => {
    const live = describedDaily() as unknown as {
      spec: { calendars: { hour: unknown }[]; timezone: string };
      policies: { overlap: string; catchupWindow: number };
      action: { args: unknown[] };
    };
    live.spec.calendars[0] = { ...live.spec.calendars[0], hour: [{ start: 7, end: 7, step: 1 }] };
    live.spec.timezone = 'UTC';
    live.policies.overlap = ScheduleOverlapPolicy.BUFFER_ONE;
    live.policies.catchupWindow = 60_000;
    live.action.args = [{ approval: 'required' }];
    const fields = scheduleDrift(live as unknown as ScheduleDescription, dailyEditionScheduleOptions()).map(
      (d) => d.split(':')[0],
    );
    expect(fields.sort()).toEqual(['calendar hour', 'catch-up window (ms)', 'input', 'overlap', 'time zone']);
  });

  test('the weekly show is compared without its input, which follows the upserter’s languages', () => {
    const weekly = weeklyEpisodeScheduleOptions(['en', 'zh']);
    const live = {
      ...describedDaily(),
      scheduleId: WEEKLY_EPISODE_SCHEDULE_ID,
      spec: {
        ...describedDaily().spec,
        calendars: [
          {
            ...describedDaily().spec.calendars?.[0],
            hour: [{ start: 8, end: 8, step: 1 }],
            minute: [{ start: 0, end: 0, step: 1 }],
            dayOfWeek: [{ start: 'SATURDAY', end: 'SATURDAY', step: 1 }],
          },
        ],
      },
      action: {
        type: 'startWorkflow',
        workflowType: 'weeklyEpisodeWorkflow',
        taskQueue: 'newsroom',
        args: [{ languages: ['en'] }],
      },
    } as unknown as ScheduleDescription;
    expect(scheduleDrift(live, weekly, { input: false })).toEqual([]);
    expect(scheduleDrift(live, weekly).map((d) => d.split(':')[0])).toEqual(['input']);
  });
});

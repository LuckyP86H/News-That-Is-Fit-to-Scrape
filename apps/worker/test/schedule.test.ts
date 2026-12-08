import { ScheduleOverlapPolicy } from '@temporalio/client';
import { describe, expect, test } from 'vitest';
import {
  DAILY_SCHEDULE_ID,
  dailyEditionScheduleOptions,
  EDITION_TIME_ZONE,
  podcastLanguagesFromEnv,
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

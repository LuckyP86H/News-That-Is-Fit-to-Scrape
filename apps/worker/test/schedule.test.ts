import { ScheduleOverlapPolicy } from '@temporalio/client';
import { describe, expect, test } from 'vitest';
import { DAILY_SCHEDULE_ID, dailyEditionScheduleOptions, EDITION_TIME_ZONE } from '../src/schedule.ts';

describe('dailyEditionScheduleOptions (Step 6)', () => {
  test('pins the plan choices: 06:30 America/Toronto, SKIP, 12-hour catch-up', () => {
    const options = dailyEditionScheduleOptions();
    expect(options.scheduleId).toBe(DAILY_SCHEDULE_ID);
    expect(options.scheduleId).toBe('daily-edition');
    expect(options.spec).toEqual({
      calendars: [{ hour: 6, minute: 30 }],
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

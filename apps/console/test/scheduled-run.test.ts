// The console's Visibility-lag fallback: the daily schedule's own record of a
// date's latest firing, described by workflow ID (fake client, synthetic IDs).
import { parseEditionDate } from '@newsroom/core';
import { type Client, ScheduleNotFoundError, WorkflowNotFoundError } from '@temporalio/client';
import { describe, expect, test } from 'vitest';
import { scheduledRunFromSchedule } from '../lib/scheduled-run';

const TZ = 'America/Toronto';

function fakeClient(options: {
  firings?: { scheduledAt: string; workflowId: string }[];
  scheduleError?: Error;
  existing?: string[];
  describeError?: Error;
}) {
  return {
    schedule: {
      getHandle: () => ({
        describe: async () => {
          if (options.scheduleError) throw options.scheduleError;
          return {
            info: {
              recentActions: (options.firings ?? []).map((f) => ({
                scheduledAt: new Date(f.scheduledAt),
                takenAt: new Date(f.scheduledAt),
                action: { type: 'startWorkflow', workflow: { workflowId: f.workflowId, firstExecutionRunId: 'r' } },
              })),
            },
          };
        },
      }),
    },
    workflow: {
      getHandle: (workflowId: string) => ({
        describe: async () => {
          if (options.describeError) throw options.describeError;
          if (!(options.existing ?? []).includes(workflowId)) {
            throw new WorkflowNotFoundError('not found', workflowId, undefined);
          }
          return {};
        },
      }),
    },
  } as unknown as Pick<Client, 'schedule' | 'workflow'>;
}

describe('scheduledRunFromSchedule (Visibility lag right after a catch-up)', () => {
  test('2026-12-15: a catch-up the schedule started 161 ms ago, not yet indexed, is found by its firing', async () => {
    const client = fakeClient({
      firings: [
        { scheduledAt: '2026-12-14T11:30:00Z', workflowId: 'daily-edition-workflow-2026-12-14T11:30:00Z' },
        { scheduledAt: '2026-12-15T11:30:00Z', workflowId: 'daily-edition-workflow-2026-12-15T11:30:00Z' },
      ],
      existing: ['daily-edition-workflow-2026-12-15T11:30:00Z'],
    });
    expect(await scheduledRunFromSchedule(client, parseEditionDate('2026-12-15'), TZ)).toBe(
      'daily-edition-workflow-2026-12-15T11:30:00Z',
    );
  });

  test("a manual trigger's later firing the same day wins", async () => {
    const client = fakeClient({
      firings: [
        { scheduledAt: '2026-12-15T11:30:00Z', workflowId: 'daily-edition-workflow-2026-12-15T11:30:00Z' },
        { scheduledAt: '2026-12-15T15:00:00Z', workflowId: 'daily-edition-workflow-2026-12-15T15:00:00Z' },
      ],
      existing: ['daily-edition-workflow-2026-12-15T11:30:00Z', 'daily-edition-workflow-2026-12-15T15:00:00Z'],
    });
    expect(await scheduledRunFromSchedule(client, parseEditionDate('2026-12-15'), TZ)).toBe(
      'daily-edition-workflow-2026-12-15T15:00:00Z',
    );
  });

  test('no schedule, no firing for the date, or an expired run: nothing; any other error propagates', async () => {
    const date = parseEditionDate('2026-12-15');
    expect(
      await scheduledRunFromSchedule(
        fakeClient({ scheduleError: new ScheduleNotFoundError('gone', 'daily-edition') }),
        date,
        TZ,
      ),
    ).toBeUndefined();
    expect(
      await scheduledRunFromSchedule(
        fakeClient({
          firings: [{ scheduledAt: '2026-12-14T11:30:00Z', workflowId: 'daily-edition-workflow-2026-12-14T11:30:00Z' }],
        }),
        date,
        TZ,
      ),
    ).toBeUndefined();
    expect(
      await scheduledRunFromSchedule(
        fakeClient({
          firings: [{ scheduledAt: '2026-12-15T11:30:00Z', workflowId: 'daily-edition-workflow-2026-12-15T11:30:00Z' }],
        }),
        date,
        TZ,
      ),
    ).toBeUndefined();
    await expect(
      scheduledRunFromSchedule(fakeClient({ scheduleError: new Error('connection refused') }), date, TZ),
    ).rejects.toThrow('connection refused');
    await expect(
      scheduledRunFromSchedule(
        fakeClient({
          firings: [{ scheduledAt: '2026-12-15T11:30:00Z', workflowId: 'daily-edition-workflow-2026-12-15T11:30:00Z' }],
          describeError: new Error('deadline exceeded'),
        }),
        date,
        TZ,
      ),
    ).rejects.toThrow('deadline exceeded');
  });
});

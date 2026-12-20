// PR #67 review: during the schedule's workflow-retry backoff (2 minutes) the
// next attempt is already RUNNING but has no workflow task. A progress query
// without a deadline blocked the console page for the whole backoff (18.7 s
// of a 20 s backoff, observed); with one, the server answers
// `9 FAILED_PRECONDITION: Workflow task is not scheduled yet.`. The panel must
// show the run as retrying, never hang, and never call that "Temporal is
// unreachable". NEWSROOM_DB points at a temp file before lib/temporal.ts (and
// the editions read model it imports) loads, as in editions.test.ts.
//
// Row 11 of docs/recurring-errors.md (the console says a fact differently from
// the CLIs) is gated here too: the retry line is held to @newsroom/core's
// retryText and to `pnpm status`'s own formatter (apps/worker/src/status-format.ts,
// imported by this test only — the console's code never imports worker code),
// and a run no worker answers is called what the CLIs call it.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type EditionProgress, parseEditionDate, retryText } from '@newsroom/core';
import type { DayStatus } from '@newsroom/core/db';
import { ServiceError } from '@temporalio/client';
import { beforeAll, describe, expect, test } from 'vitest';
import { dayText } from '../../worker/src/status-format.ts';
import { noWorkerText, sentence } from '../lib/progress.ts';

process.env.NEWSROOM_DB = join(mkdtempSync(join(tmpdir(), 'newsroom-console-test-')), 'newsroom.db');

let temporal: typeof import('../lib/temporal.ts');

beforeAll(async () => {
  temporal = await import('../lib/temporal.ts');
});

const NOW = Date.parse('2026-12-17T11:31:00.000Z');
const TZ = 'America/Toronto';

/** A client whose withDeadline records the deadline it was given. */
function fakeClient(deadlines: number[]) {
  return {
    withDeadline: async <R>(deadline: number | Date, fn: () => Promise<R>): Promise<R> => {
      deadlines.push(Number(deadline));
      return fn();
    },
  };
}

function runThatThrows(err: unknown) {
  return {
    source: 'scheduled' as const,
    handle: {
      query: async (): Promise<EditionProgress> => {
        throw err;
      },
    },
  };
}

describe('runningProgress (PR #67 review: progress during a workflow retry backoff)', () => {
  test('a pending attempt whose first task starts later reads as retrying, without querying it', async () => {
    const deadlines: number[] = [];
    const state = await temporal.runningProgress(
      fakeClient(deadlines),
      runThatThrows(new Error('must not be queried')),
      { executionTime: new Date(NOW + 60_000) },
      NOW,
      TZ,
    );
    expect(state).toEqual({
      kind: 'retrying',
      source: 'scheduled',
      startsAt: '2026-12-17T11:32:00.000Z',
      text: 'retrying: the next attempt starts at 06:32; the last attempt failed',
    });
    expect(deadlines).toEqual([]);
  });

  test('a query refused with FAILED_PRECONDITION "not scheduled yet" reads as retrying, and the query has a deadline', async () => {
    const deadlines: number[] = [];
    const notScheduledYet = new ServiceError('Failed to query Workflow', {
      cause: Object.assign(new Error('9 FAILED_PRECONDITION: Workflow task is not scheduled yet.'), { code: 9 }),
    });
    const state = await temporal.runningProgress(
      fakeClient(deadlines),
      runThatThrows(notScheduledYet),
      { executionTime: new Date(NOW - 1_000) },
      NOW,
      TZ,
    );
    expect(state).toEqual({
      kind: 'retrying',
      source: 'scheduled',
      text: 'retrying: the next attempt starts shortly; the last attempt failed',
    });
    expect(deadlines).toEqual([NOW + 5_000]);
  });
});

/** The retry line the panel shows for a run whose next attempt starts at `at`. */
async function panelRetryLine(at: string, timeZone = TZ): Promise<string> {
  const now = Date.parse(at) - 60_000;
  const state = await temporal.runningProgress(
    fakeClient([]),
    runThatThrows(new Error('must not be queried')),
    { executionTime: new Date(at) },
    now,
    timeZone,
  );
  if (state.kind !== 'retrying') throw new Error(`expected retrying, got ${state.kind}`);
  return sentence(state.text);
}

describe('(2026-12-20 real-app validation: the console showed the retry time in UTC, the CLIs in local time)', () => {
  test.each([
    ['winter, UTC-5', '2026-12-17T11:32:00.000Z', '06:32'],
    ['summer, UTC-4', '2026-07-15T10:32:00.000Z', '06:32'],
  ])('%s: the clock time is the edition time zone, never UTC', async (_season, at, clock) => {
    const line = await panelRetryLine(at);
    expect(line).toBe(`Retrying: the next attempt starts at ${clock}; the last attempt failed.`);
    expect(line).not.toMatch(/UTC/);
  });

  test("the panel's line is core retryText's, word for word", async () => {
    const at = '2026-11-30T11:52:00.000Z';
    expect(await panelRetryLine(at)).toBe(sentence(retryText({ at }, TZ)));
  });

  test('the panel and `pnpm status` name the same start time for the same run', async () => {
    const at = '2026-11-30T11:52:00.000Z';
    const day: DayStatus = {
      date: parseEditionDate('2026-11-30'),
      edition: { kind: 'running', retry: { at, attempt: 2, message: 'a synthetic failure' } },
      podcasts: { en: { kind: 'none' }, zh: { kind: 'none' } },
      drops: [],
      spend: { textUsd: 0, speechUsd: 0, unpriced: [] },
    };
    const clockOf = (text: string) => /starts at (\d\d:\d\d)/.exec(text)?.[1];
    const status = dayText(day, TZ);
    expect(clockOf(status)).toBe('06:52');
    expect(clockOf(await panelRetryLine(at))).toBe(clockOf(status));
  });

  test('the panel names the attempt and the last failure from the start event, as the CLIs do', async () => {
    const at = '2026-11-30T11:52:00.000Z';
    const handle = {
      query: async (): Promise<EditionProgress> => {
        throw new Error('must not be queried');
      },
      fetchHistory: async () => ({
        events: [
          {
            workflowExecutionStartedEventAttributes: {
              attempt: 2,
              continuedFailure: {
                message: 'Activity task failed',
                cause: { message: 'connect ECONNREFUSED 127.0.0.1:11434', cause: null },
              },
            },
          },
        ],
      }),
    };
    const state = await temporal.runningProgress(
      fakeClient([]),
      { source: 'scheduled', handle },
      { executionTime: new Date(at) },
      Date.parse(at) - 60_000,
      TZ,
    );
    if (state.kind !== 'retrying') throw new Error(`expected retrying, got ${state.kind}`);
    const day: DayStatus = {
      date: parseEditionDate('2026-11-30'),
      edition: { kind: 'running', retry: { at, attempt: 2, message: 'connect ECONNREFUSED 127.0.0.1:11434' } },
      podcasts: { en: { kind: 'none' }, zh: { kind: 'none' } },
      drops: [],
      spend: { textUsd: 0, speechUsd: 0, unpriced: [] },
    };
    expect(state.text).toBe(
      'retrying: attempt 2 starts at 06:52; the last attempt failed: connect ECONNREFUSED 127.0.0.1:11434',
    );
    expect(dayText(day, TZ)).toContain(state.text);
  });

  test('a history Temporal will not serve still leaves the start time', async () => {
    const at = '2026-11-30T11:52:00.000Z';
    expect(
      await temporal.retryFacts({ fetchHistory: async () => Promise.reject(new Error('history unavailable')) }, at),
    ).toEqual({ at });
  });

  test('a history fetch that never settles is bounded by the deadline', async () => {
    const at = '2026-11-30T11:52:00.000Z';
    expect(await temporal.retryFacts({ fetchHistory: () => new Promise<never>(() => {}) }, at, 20)).toEqual({ at });
  });

  test('a long last-failure message is cut to one line of 200 characters, as edition:report cuts it', async () => {
    const message = `first line\n${'x'.repeat(300)}`;
    const retry = await temporal.retryFacts(
      {
        fetchHistory: async () => ({
          events: [{ workflowExecutionStartedEventAttributes: { continuedFailure: { message } } }],
        }),
      },
      undefined,
    );
    expect(retry.message).toHaveLength(200);
    expect(retry.message).not.toContain('\n');
    expect(retry.message?.endsWith('…')).toBe(true);
  });

  test('the time zone is the one the server is given (NEWSROOM_TIME_ZONE), not a fixed one', async () => {
    expect(await panelRetryLine('2026-12-17T11:32:00.000Z', 'Europe/Berlin')).toMatch(/starts at 12:32;/);
  });
});

describe('(2026-12-20 audit: a run no worker answers read as "Temporal is unreachable"; the CLIs say no worker answered)', () => {
  // Both shapes were seen against a real dev server with no worker polling:
  // the query hits the console's 5 s deadline as CANCELLED or DEADLINE_EXCEEDED.
  test.each([
    ['1 CANCELLED: Call cancelled', 1],
    ['4 DEADLINE_EXCEEDED: Deadline exceeded after 4.999s', 4],
  ])('a query that times out (%s) reads as no worker, with the error kept', async (message, code) => {
    const timedOut = new ServiceError('Failed to query Workflow', {
      cause: Object.assign(new Error(message), { code }),
    });
    const state = await temporal.runningProgress(
      fakeClient([]),
      runThatThrows(timedOut),
      { executionTime: new Date(NOW) },
      NOW,
      TZ,
    );
    expect(state).toEqual({ kind: 'no-worker', source: 'scheduled', error: message });
  });

  test('any other query failure after describe() succeeded follows the CLI rule: no worker answered', async () => {
    const unavailable = new ServiceError('Failed to query Workflow', {
      cause: Object.assign(new Error('14 UNAVAILABLE: Connection refused'), { code: 14 }),
    });
    const state = await temporal.runningProgress(
      fakeClient([]),
      runThatThrows(unavailable),
      { executionTime: new Date(NOW) },
      NOW,
      TZ,
    );
    expect(state.kind).toBe('no-worker');
  });

  test("the panel's sentence opens with `pnpm status`'s words and never blames Temporal", async () => {
    const day: DayStatus = {
      date: parseEditionDate('2026-11-30'),
      edition: { kind: 'running' },
      podcasts: { en: { kind: 'none' }, zh: { kind: 'none' } },
      drops: [],
      spend: { textUsd: 0, speechUsd: 0, unpriced: [] },
    };
    const status = dayText(day, TZ); // 'running, but no worker answered the progress query'
    const panel = noWorkerText('1 CANCELLED: Call cancelled');
    expect(panel.toLowerCase().startsWith(status)).toBe(true);
    expect(panel).not.toMatch(/unreachable/i);
  });
});

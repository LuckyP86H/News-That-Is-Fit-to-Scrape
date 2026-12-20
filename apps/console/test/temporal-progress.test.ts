// PR #67 review: during the schedule's workflow-retry backoff (2 minutes) the
// next attempt is already RUNNING but has no workflow task. A progress query
// without a deadline blocked the console page for the whole backoff (18.7 s
// of a 20 s backoff, observed); with one, the server answers
// `9 FAILED_PRECONDITION: Workflow task is not scheduled yet.`. The panel must
// show the run as retrying, never hang, and never call that "Temporal is
// unreachable". NEWSROOM_DB points at a temp file before lib/temporal.ts (and
// the editions read model it imports) loads, as in editions.test.ts.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EditionProgress } from '@newsroom/core';
import { ServiceError } from '@temporalio/client';
import { beforeAll, describe, expect, test } from 'vitest';

process.env.NEWSROOM_DB = join(mkdtempSync(join(tmpdir(), 'newsroom-console-test-')), 'newsroom.db');

let temporal: typeof import('../lib/temporal.ts');

beforeAll(async () => {
  temporal = await import('../lib/temporal.ts');
});

const NOW = Date.parse('2026-12-17T11:31:00.000Z');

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
    );
    expect(state).toEqual({ kind: 'retrying', source: 'scheduled', startsAt: '2026-12-17T11:32:00.000Z' });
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
    );
    expect(state).toEqual({ kind: 'retrying', source: 'scheduled' });
    expect(deadlines).toEqual([NOW + 5_000]);
  });

  test('any other query failure still surfaces (getProgress reports it as unreachable)', async () => {
    const unavailable = new ServiceError('Failed to query Workflow', {
      cause: Object.assign(new Error('14 UNAVAILABLE: Connection refused'), { code: 14 }),
    });
    await expect(
      temporal.runningProgress(fakeClient([]), runThatThrows(unavailable), { executionTime: new Date(NOW) }, NOW),
    ).rejects.toBe(unavailable);
  });
});

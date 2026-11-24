import { fileURLToPath } from 'node:url';
import {
  approveUpdate,
  type DailyEditionInput,
  type EditionProgress,
  progressQuery,
  rejectUpdate,
} from '@newsroom/core';
import type { WorkflowHandle } from '@temporalio/client';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { dailyEditionWorkflow } from '../src/workflows/index.ts';
import { testDeps } from './helpers.ts';

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});
const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function startEdition(deps: ActivityDeps, workflowId: string, input: DailyEditionInput) {
  const acts = createActivities(deps);
  const { summarizeStory, ...newsroomActivities } = acts;
  const newsroom = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'newsroom',
    workflowsPath: WORKFLOWS_PATH,
    activities: newsroomActivities,
  });
  const llmWorker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'llm',
    activities: { summarizeStory },
    maxConcurrentActivityTaskExecutions: 1,
  });
  const runs = Promise.all([newsroom.run(), llmWorker.run()]);
  const handle: WorkflowHandle<typeof dailyEditionWorkflow> = await env.client.workflow.start(dailyEditionWorkflow, {
    taskQueue: 'newsroom',
    workflowId,
    args: [input],
  });
  return {
    handle,
    shutdown: async () => {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    },
  };
}

async function waitForStage(handle: WorkflowHandle<typeof dailyEditionWorkflow>, stage: EditionProgress['stage']) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const p = await handle.query(progressQuery);
    if (p.stage === stage) return p;
    await sleep(25);
  }
  throw new Error('timeout waiting for stage');
}

function errChain(e: unknown): string {
  const msgs: string[] = [];
  let cur: unknown = e;
  while (cur instanceof Error) {
    msgs.push(cur.message);
    cur = (cur as { cause?: unknown }).cause;
  }
  return msgs.join(' | ') || String(e);
}

async function probe(
  label: string,
  attempt: (handle: WorkflowHandle<typeof dailyEditionWorkflow>) => Promise<unknown>,
): Promise<void> {
  const run = await startEdition(testDeps(), `probe-${label}`, {
    editionDate: '2026-11-22',
    approval: 'required',
    approvalTimeout: '2 hours',
  });
  try {
    await waitForStage(run.handle, 'awaiting-approval');
    try {
      await attempt(run.handle);
      console.log(`PROBE ${label}: ACCEPTED`);
    } catch (e) {
      console.log(`PROBE ${label}: REFUSED ${errChain(e)}`);
    }
    try {
      const p = await run.handle.query(progressQuery);
      console.log(`PROBE ${label}: progress-after ${JSON.stringify(p)}`);
    } catch (e) {
      console.log(`PROBE ${label}: query-after failed ${errChain(e)}`);
    }
    // Clean finish if still awaiting approval.
    try {
      await run.handle.executeUpdate(approveUpdate);
      console.log(`PROBE ${label}: cleanup approve ACCEPTED`);
    } catch (e) {
      console.log(`PROBE ${label}: cleanup approve REFUSED ${errChain(e)}`);
    }
    const result = await Promise.race([run.handle.result(), sleep(15_000).then(() => 'RESULT-TIMEOUT' as const)]);
    console.log(`PROBE ${label}: final ${JSON.stringify(result)}`);
    expect(true).toBe(true);
  } finally {
    await run.shutdown();
  }
}

describe('probe malformed update arguments (temporary, CI evidence only)', () => {
  test('reject with missing reason argument', async () => {
    await probe('reject-missing', (h) =>
      (h as unknown as { executeUpdate: (u: unknown, o: unknown) => Promise<unknown> }).executeUpdate(rejectUpdate, {
        args: [],
      }),
    );
  });
  test('reject with wrong-type (number) reason argument', async () => {
    await probe('reject-wrongtype', (h) =>
      (h as unknown as { executeUpdate: (u: unknown, o: unknown) => Promise<unknown> }).executeUpdate(rejectUpdate, {
        args: [123],
      }),
    );
  });
  test('approve with a bogus extra argument', async () => {
    await probe('approve-bogus', (h) =>
      (h as unknown as { executeUpdate: (u: unknown, o: unknown) => Promise<unknown> }).executeUpdate(approveUpdate, {
        args: ['bogus'],
      }),
    );
  });
});

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  approveUpdate,
  type DailyEditionInput,
  type EditionProgress,
  progressQuery,
  rejectUpdate,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import type { WorkflowHandle } from '@temporalio/client';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { dailyEditionWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, testDeps } from './helpers.ts';

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

interface RunningEdition {
  handle: WorkflowHandle<typeof dailyEditionWorkflow>;
  /** Stops both workers; call after the workflow result has been awaited (or the run terminated). */
  shutdown: () => Promise<void>;
}

/** Starts one edition workflow in the background, with the production two-queue worker split. */
async function startEdition(
  deps: ActivityDeps,
  workflowId: string,
  input: DailyEditionInput,
  wrap?: (acts: ReturnType<typeof createActivities>) => ReturnType<typeof createActivities>,
): Promise<RunningEdition> {
  const created = createActivities(deps);
  const acts = wrap ? wrap(created) : created;
  const { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, ...newsroomActivities } = acts;
  const newsroom = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'newsroom',
    workflowsPath: WORKFLOWS_PATH,
    plugins: [aiSdkTestPlugin()],
    activities: newsroomActivities,
  });
  const llmWorker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'llm',
    activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle },
    maxConcurrentActivityTaskExecutions: 1,
  });
  const runs = Promise.all([newsroom.run(), llmWorker.run()]);
  // If start fails, don't leave the workers running.
  const handle = await env.client.workflow
    .start(dailyEditionWorkflow, { taskQueue: 'newsroom', workflowId, args: [input] })
    .catch(async (err) => {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
      throw err;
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Asserts that an update was refused with a message matching `pattern`.
 * A validator refusal reaches the client as a generic 'Workflow Update failed'
 * error whose cause chain carries the validator's own message (probed against
 * SDK 1.26), so the whole chain is searched, not just the top message.
 */
async function expectUpdateRefused(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  const err: unknown = await promise.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  const messages: string[] = [];
  let cur: unknown = err;
  while (cur instanceof Error) {
    messages.push(cur.message);
    cur = (cur as { cause?: unknown }).cause;
  }
  expect(messages.join(' | ')).toMatch(pattern);
}

/** Asserts that a workflow run failed with a message matching `pattern` (cause chain searched, as above). */
async function expectWorkflowFailed(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  const err: unknown = await promise.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  const messages: string[] = [];
  let cur: unknown = err;
  while (cur instanceof Error) {
    messages.push(cur.message);
    cur = (cur as { cause?: unknown }).cause;
  }
  expect(messages.join(' | ')).toMatch(pattern);
}

/** Polls progressQuery (real time) until the workflow reports the given stage. */
async function waitForStage(
  handle: RunningEdition['handle'],
  stage: EditionProgress['stage'],
): Promise<EditionProgress> {
  const deadline = Date.now() + 30_000;
  let last: EditionProgress | undefined;
  while (Date.now() < deadline) {
    last = await handle.query(progressQuery);
    if (last.stage === stage) return last;
    await sleep(25);
  }
  throw new Error(`Timed out waiting for stage ${stage}; last seen: ${JSON.stringify(last)}`);
}

describe('dailyEditionWorkflow approval (Step 5)', () => {
  test('approve → published', async () => {
    const deps = testDeps();
    const run = await startEdition(deps, 'edition-approval-test-approve', {
      editionDate: '2026-11-22',
      approval: 'required',
      approvalTimeout: '2 hours',
    });
    try {
      const waiting = await waitForStage(run.handle, 'awaiting-approval');
      expect(waiting.storiesTotal).toBeGreaterThan(0);
      // LEARNING.md proposals 1+2: every clustered story is accounted for —
      // done, or dropped with a reason. The full-fixture edition contains
      // empty-source stories (feed items with no excerpt text), which the
      // empty-source skip drops before any model call, so storiesDone alone
      // no longer equals storiesTotal; with the mock model every child that
      // runs succeeds, so every drop here is an empty-source skip.
      expect(waiting.storiesDone + waiting.droppedStories.length).toBe(waiting.storiesTotal);
      expect(waiting.droppedStories.every((d) => d.reason === 'empty-source')).toBe(true);
      await run.handle.executeUpdate(approveUpdate);
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
      expect(result.decision).toBe('approved');
      expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);
      const [edition] = deps.db.select().from(schema.editions).all();
      expect(edition?.status).toBe('published');
    } finally {
      await run.shutdown();
    }
  });

  test('reject → not published', async () => {
    const deps = testDeps();
    let publishCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-reject',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '2 hours' },
      (acts) => ({
        ...acts,
        publishEdition: async (input: { editionDate: string }) => {
          publishCalls++;
          return acts.publishEdition(input);
        },
      }),
    );
    try {
      await waitForStage(run.handle, 'awaiting-approval');
      await run.handle.executeUpdate(rejectUpdate, { args: ['not today'] });
      const result = await run.handle.result();
      expect(result.stage).toBe('rejected');
      expect(result.decision).toBe('rejected');
      expect(result.rejectionReason).toBe('not today');
      expect(publishCalls).toBe(0);
      expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(false);
      // The rejection is persisted on the editions row (PR #16 review): before
      // this fix the row stayed 'draft' forever and the reason lived only in
      // the workflow result above.
      const [edition] = deps.db.select().from(schema.editions).all();
      expect(edition?.status).toBe('rejected');
      expect(edition?.rejectionReason).toBe('not today');
    } finally {
      await run.shutdown();
    }
  });

  test('no decision → approval timeout auto-publishes', async () => {
    const deps = testDeps();
    const run = await startEdition(deps, 'edition-approval-test-timeout', {
      editionDate: '2026-11-22',
      approval: 'required',
      approvalTimeout: '5 seconds',
    });
    try {
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
      expect(result.decision).toBe('approved');
      const [edition] = deps.db.select().from(schema.editions).all();
      expect(edition?.status).toBe('published');
    } finally {
      await run.shutdown();
    }
  });

  test('validator refuses approve outside awaiting-approval, and progress moves while summarizing', async () => {
    const deps = testDeps();
    // Slow each summary down (real time) so the summarizing stage is observable and updatable-against.
    const run = await startEdition(
      deps,
      'edition-approval-test-validator',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '2 hours' },
      (acts) => ({
        ...acts,
        summarizeStory: async (input: { storyId: number; promptVersion: string }) => {
          await sleep(600);
          return acts.summarizeStory(input);
        },
      }),
    );
    try {
      const summarizing = await waitForStage(run.handle, 'summarizing');
      expect(summarizing.storiesTotal).toBeGreaterThan(0);
      await expectUpdateRefused(run.handle.executeUpdate(approveUpdate), /not awaiting approval/);
      await expectUpdateRefused(
        run.handle.executeUpdate(rejectUpdate, { args: ['too early'] }),
        /not awaiting approval/,
      );
      // The refused updates changed nothing: the edition still reaches awaiting-approval and can be approved.
      await waitForStage(run.handle, 'awaiting-approval');
      await run.handle.executeUpdate(approveUpdate);
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
    } finally {
      await run.shutdown();
    }
  });

  test('double approve is refused and publish still runs exactly once', async () => {
    const deps = testDeps();
    let publishCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-double',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '2 hours' },
      (acts) => ({
        ...acts,
        publishEdition: async (input: { editionDate: string }) => {
          publishCalls++;
          return acts.publishEdition(input);
        },
      }),
    );
    try {
      await waitForStage(run.handle, 'awaiting-approval');
      await run.handle.executeUpdate(approveUpdate);
      // The second approve is refused: by the validator if the workflow is still in
      // awaiting-approval with a decision recorded, or because it has already moved on/completed.
      await expectUpdateRefused(
        run.handle.executeUpdate(approveUpdate),
        /not awaiting approval|already decided|already completed|not found/i,
      );
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
      expect(publishCalls).toBe(1);
    } finally {
      await run.shutdown();
    }
  });

  test('approve after reject is refused; decision stays rejected and nothing publishes', async () => {
    const deps = testDeps();
    let publishCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-approve-after-reject',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '2 hours' },
      (acts) => ({
        ...acts,
        publishEdition: async (input: { editionDate: string }) => {
          publishCalls++;
          return acts.publishEdition(input);
        },
      }),
    );
    try {
      await waitForStage(run.handle, 'awaiting-approval');
      await run.handle.executeUpdate(rejectUpdate, { args: ['not today'] });
      const result = await run.handle.result();
      expect(result.stage).toBe('rejected');
      expect(result.decision).toBe('rejected');
      expect(publishCalls).toBe(0);
      await expectUpdateRefused(
        run.handle.executeUpdate(approveUpdate),
        /not awaiting approval|already completed|not found/i,
      );
      expect(publishCalls).toBe(0);
      expect(result.decision).toBe('rejected');
      // The refused approve did not disturb the persisted rejection.
      const [edition] = deps.db.select().from(schema.editions).all();
      expect(edition?.status).toBe('rejected');
      expect(edition?.rejectionReason).toBe('not today');
    } finally {
      await run.shutdown();
    }
  });

  test('reject after approve is refused; decision stays approved and publish stays exactly once', async () => {
    const deps = testDeps();
    let publishCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-reject-after-approve',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '2 hours' },
      (acts) => ({
        ...acts,
        publishEdition: async (input: { editionDate: string }) => {
          publishCalls++;
          return acts.publishEdition(input);
        },
      }),
    );
    try {
      await waitForStage(run.handle, 'awaiting-approval');
      await run.handle.executeUpdate(approveUpdate);
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
      expect(result.decision).toBe('approved');
      expect(publishCalls).toBe(1);
      await expectUpdateRefused(
        run.handle.executeUpdate(rejectUpdate, { args: ['too late'] }),
        /not awaiting approval|already completed|not found/i,
      );
      expect(publishCalls).toBe(1);
      expect(result.decision).toBe('approved');
    } finally {
      await run.shutdown();
    }
  });

  test('approve after timeout auto-publish is refused; publish stays exactly once', async () => {
    const deps = testDeps();
    let publishCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-approve-after-timeout',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '5 seconds' },
      (acts) => ({
        ...acts,
        publishEdition: async (input: { editionDate: string }) => {
          publishCalls++;
          return acts.publishEdition(input);
        },
      }),
    );
    try {
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
      expect(result.decision).toBe('approved');
      expect(publishCalls).toBe(1);
      await expectUpdateRefused(
        run.handle.executeUpdate(approveUpdate),
        /not awaiting approval|already completed|not found/i,
      );
      expect(publishCalls).toBe(1);
    } finally {
      await run.shutdown();
    }
  });

  test('reject after timeout auto-publish is refused; publish stays exactly once', async () => {
    const deps = testDeps();
    let publishCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-reject-after-timeout',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '5 seconds' },
      (acts) => ({
        ...acts,
        publishEdition: async (input: { editionDate: string }) => {
          publishCalls++;
          return acts.publishEdition(input);
        },
      }),
    );
    try {
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
      expect(result.decision).toBe('approved');
      expect(publishCalls).toBe(1);
      await expectUpdateRefused(
        run.handle.executeUpdate(rejectUpdate, { args: ['too late'] }),
        /not awaiting approval|already completed|not found/i,
      );
      expect(publishCalls).toBe(1);
    } finally {
      await run.shutdown();
    }
  });

  test('an unrecognized approval value is refused at the top, before any activity runs', async () => {
    const deps = testDeps();
    let listSourcesCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-bogus-mode',
      { editionDate: '2026-11-22', approval: 'whenever' } as unknown as DailyEditionInput,
      (acts) => ({
        ...acts,
        listSources: async () => {
          listSourcesCalls++;
          return acts.listSources();
        },
      }),
    );
    try {
      // Before the fix this input silently behaved as 'auto' and published.
      await expectWorkflowFailed(run.handle.result(), /Invalid approval mode "whenever"/);
      expect(listSourcesCalls).toBe(0);
      expect(deps.db.select().from(schema.editions).all()).toHaveLength(0);
    } finally {
      await run.shutdown();
    }
  });

  test('an invalid approvalTimeout fails at the top, not after rendering', async () => {
    const deps = testDeps();
    const run = await startEdition(deps, 'edition-approval-test-bogus-timeout', {
      editionDate: '2026-11-22',
      approval: 'required',
      approvalTimeout: 'a while',
    });
    try {
      await expectWorkflowFailed(run.handle.result(), /Invalid approval timeout "a while"/);
      // Nothing was fetched, rendered or stored: the failure came first.
      expect(deps.db.select().from(schema.editions).all()).toHaveLength(0);
      expect(existsSync(join(deps.dataDir, 'editions', '2026-11-22.md'))).toBe(false);
    } finally {
      await run.shutdown();
    }
  });

  test('malformed update arguments are refused and leave the edition awaiting approval', async () => {
    const deps = testDeps();
    let publishCalls = 0;
    const run = await startEdition(
      deps,
      'edition-approval-test-malformed',
      { editionDate: '2026-11-22', approval: 'required', approvalTimeout: '2 hours' },
      (acts) => ({
        ...acts,
        publishEdition: async (input: { editionDate: string }) => {
          publishCalls++;
          return acts.publishEdition(input);
        },
      }),
    );
    try {
      await waitForStage(run.handle, 'awaiting-approval');
      // Raw handle: the typed client cannot express malformed arguments.
      const raw = run.handle as unknown as {
        executeUpdate: (update: unknown, options?: { args: unknown[] }) => Promise<unknown>;
      };
      await expectUpdateRefused(
        raw.executeUpdate(rejectUpdate, { args: [] }),
        /rejection reason must be a non-empty string/,
      );
      let progress = await run.handle.query(progressQuery);
      expect(progress.stage).toBe('awaiting-approval');
      expect(progress.decision).toBeUndefined();
      await expectUpdateRefused(
        raw.executeUpdate(rejectUpdate, { args: [123] }),
        /rejection reason must be a non-empty string/,
      );
      progress = await run.handle.query(progressQuery);
      expect(progress.stage).toBe('awaiting-approval');
      expect(progress.decision).toBeUndefined();
      await expectUpdateRefused(
        raw.executeUpdate(rejectUpdate, { args: ['   '] }),
        /rejection reason must be a non-empty string/,
      );
      progress = await run.handle.query(progressQuery);
      expect(progress.stage).toBe('awaiting-approval');
      expect(progress.decision).toBeUndefined();
      await expectUpdateRefused(raw.executeUpdate(approveUpdate, { args: ['bogus'] }), /approve takes no arguments/);
      progress = await run.handle.query(progressQuery);
      expect(progress.stage).toBe('awaiting-approval');
      expect(progress.decision).toBeUndefined();
      expect(publishCalls).toBe(0);
      // After the refused malformed updates, a well-formed approve still works exactly once.
      await run.handle.executeUpdate(approveUpdate);
      const result = await run.handle.result();
      expect(result.stage).toBe('published');
      expect(result.decision).toBe('approved');
      expect(publishCalls).toBe(1);
    } finally {
      await run.shutdown();
    }
  });
});

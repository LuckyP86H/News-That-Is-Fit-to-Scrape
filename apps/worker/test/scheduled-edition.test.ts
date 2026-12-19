import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEDULED_START_TIME_ATTRIBUTE } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { type DailyEditionInput, type DailyEditionResult, dailyEditionWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, testDeps } from './helpers.ts';

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  // createLocal (the real dev server), not createTimeSkipping: the Java
  // time-skipping test server does not define the TemporalScheduledStartTime
  // system search attribute, so a workflow cannot be started with it there
  // ("search attribute TemporalScheduledStartTime is not defined", CI run
  // 45431616447 on the first Step 6 head). Only a real server defines the
  // attribute — the plan's Step 1 lesson: use createLocal for tests that
  // need real-server behaviour. The other workflow test files keep
  // createTimeSkipping; this file's subject is the one exception.
  env = await TestWorkflowEnvironment.createLocal();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

/** Runs one edition workflow with no explicit date, like a schedule-started run. */
async function runUndatedEdition(
  deps: ActivityDeps,
  workflowId: string,
  scheduledStartTime?: Date,
  input: DailyEditionInput = {},
): Promise<DailyEditionResult> {
  const {
    summarizeStory,
    checkSummary,
    discardSummary,
    checkHackerNewsArticle,
    checkVocabulary,
    ...newsroomActivities
  } = createActivities(deps);
  const newsroom = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'newsroom',
    workflowsPath: WORKFLOWS_PATH,
    plugins: [aiSdkTestPlugin()],
    activities: { ...newsroomActivities, discardSummary },
  });
  const llmWorker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'llm',
    activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
    maxConcurrentActivityTaskExecutions: 1,
  });
  const runs = Promise.all([newsroom.run(), llmWorker.run()]);
  try {
    return await env.client.workflow.execute(dailyEditionWorkflow, {
      taskQueue: 'newsroom',
      workflowId,
      args: [input],
      ...(scheduledStartTime ? { searchAttributes: { [SCHEDULED_START_TIME_ATTRIBUTE]: [scheduledStartTime] } } : {}),
    });
  } finally {
    newsroom.shutdown();
    llmWorker.shutdown();
    await runs;
  }
}

describe('dailyEditionWorkflow edition dating (Step 6)', () => {
  test('a schedule-started run editions its scheduled slot, not today', async () => {
    // The test clock (deps.now) sits on 2026-11-22; the scheduled slot is the
    // 06:30 Toronto slot two days earlier — the backfill/catch-up shape.
    const deps = testDeps();
    const result = await runUndatedEdition(deps, 'edition-scheduled-test', new Date('2026-11-20T11:30:00Z'));

    expect(result.editionDate).toBe('2026-11-20');
    expect(result.stage).toBe('published');
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-20.md'))).toBe(true);
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(false);
    const [edition] = deps.db.select().from(schema.editions).all();
    expect(edition).toMatchObject({ date: '2026-11-20', status: 'published' });
  });

  test('an undated manual run falls back to today in the edition time zone', async () => {
    const deps = testDeps(); // now = 2026-11-22T12:00:00Z = 07:00 EST that day
    const result = await runUndatedEdition(deps, 'edition-undated-test');

    expect(result.editionDate).toBe('2026-11-22');
    expect(result.stage).toBe('published');
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);
  });

  // The wake gate's deadline is the scheduled start plus the 12-hour catch-up
  // window — the attribute this real server sets, which a retried attempt
  // keeps — not the time the run happens to start (a catch-up fired late in
  // a closed-lid DarkWake must not wait another 12 h into the next morning).
  test('wake gate (2026-12-15 shape: catch-up fired late with the lid closed): gives up at scheduled start + 12 h', async () => {
    let wakeChecks = 0;
    const deps = testDeps({
      checkWake: async () => {
        wakeChecks++;
        return { sustainable: false, reason: 'clamshell-sleep' };
      },
    });
    // Scheduled 11 h 59 min 57 s ago: about 3 s of the window are left.
    const scheduled = new Date(Date.now() - 12 * 3_600_000 + 3_000);
    const started = Date.now();
    await expect(
      runUndatedEdition(deps, 'edition-wake-deadline-test', scheduled, { wakePollInterval: '1 second' }),
    ).rejects.toMatchObject({ cause: expect.objectContaining({ type: 'HostAsleep' }) });
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(wakeChecks).toBeGreaterThanOrEqual(1); // 1 when worker start-up already used the 3 s
    expect(deps.db.select().from(schema.stories).all()).toEqual([]);
  }, 30_000);

  test('wake gate: a run past its window still publishes when the host is awake (check first, then the deadline)', async () => {
    const deps = testDeps(); // checkWake: awake
    const scheduled = new Date(Date.now() - 13 * 3_600_000);
    const result = await runUndatedEdition(deps, 'edition-wake-late-awake-test', scheduled);
    expect(result.stage).toBe('published');
  });
});

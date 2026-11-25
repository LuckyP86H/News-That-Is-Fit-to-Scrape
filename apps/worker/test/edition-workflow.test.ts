import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCES } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { type DailyEditionResult, dailyEditionWorkflow } from '../src/workflows/index.ts';
import { CHECK_OK, fixtureFetch, GOOD_SUMMARY, mockModel, testDeps } from './helpers.ts';

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

/** Runs one edition workflow against the given deps, with the production two-queue worker split. */
async function runEdition(
  deps: ActivityDeps,
  workflowId: string,
  wrap?: (acts: ReturnType<typeof createActivities>) => ReturnType<typeof createActivities>,
): Promise<DailyEditionResult> {
  const acts = wrap ? wrap(createActivities(deps)) : createActivities(deps);
  const { summarizeStory, checkSummary, ...newsroomActivities } = acts;
  const newsroom = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'newsroom',
    workflowsPath: WORKFLOWS_PATH,
    activities: newsroomActivities,
  });
  const llmWorker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'llm',
    activities: { summarizeStory, checkSummary },
    maxConcurrentActivityTaskExecutions: 1,
  });
  const runs = Promise.all([newsroom.run(), llmWorker.run()]);
  try {
    return await env.client.workflow.execute(dailyEditionWorkflow, {
      taskQueue: 'newsroom',
      workflowId,
      args: [{ editionDate: '2026-11-22' }],
    });
  } finally {
    newsroom.shutdown();
    llmWorker.shutdown();
    await runs;
  }
}

const notFound = () => new Response('not found', { status: 404 });

describe('dailyEditionWorkflow', () => {
  test('(a) one feed fails non-retryably: edition still published, source listed as missing', async () => {
    const qbitai = SOURCES.find((s) => s.id === 'qbitai');
    if (!qbitai) throw new Error('qbitai source missing');
    const deps = testDeps({ fetch: fixtureFetch({ [qbitai.feedUrl]: notFound }) });

    const result = await runEdition(deps, 'edition-workflow-test-a');

    expect(result.stage).toBe('published');
    expect(result.missingSources).toEqual(['qbitai']);
    expect(result.storiesTotal).toBeGreaterThan(0);
    expect(result.storyCount).toBeGreaterThan(0);
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);
    const [edition] = deps.db.select().from(schema.editions).all();
    expect(edition).toMatchObject({ status: 'published', missingSources: ['qbitai'] });
  });

  test('(b) summarizeStory keeps failing for one story: that story is skipped, edition still published', async () => {
    // Only The Verge AI succeeds; its fixture has 3 items, one about "killer robots".
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = notFound;
    const good = mockModel(GOOD_SUMMARY);
    const checkOk = mockModel(CHECK_OK);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        // Step 8: the self-check is a second model call per story; it passes here —
        // this test's subject is the summarize failure, not the check.
        if (prompt.includes('fact-checker')) return checkOk.doStream(options);
        if (prompt.includes('killer robots')) throw new Error('model is down');
        return good.doStream(options);
      },
    });
    const deps = testDeps({ fetch: fixtureFetch(overrides), model });

    const result = await runEdition(deps, 'edition-workflow-test-b');

    expect(result.stage).toBe('published');
    expect(result.missingSources).toHaveLength(6);
    expect(result.storiesTotal).toBe(3);
    // The failing story was attempted (and failed) but the other two were summarized and published.
    expect(result.storiesDone).toBe(2);
    expect(result.storyCount).toBe(2);
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(2);
    const failed = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => !c.ok);
    expect(failed.length).toBeGreaterThan(0);
  });

  test('(c) publishEdition runs exactly once for the edition', async () => {
    let publishCalls = 0;
    const deps = testDeps();
    const result = await runEdition(deps, 'edition-workflow-test-c', (acts) => ({
      ...acts,
      publishEdition: async (input: { editionDate: string }) => {
        publishCalls++;
        return acts.publishEdition(input);
      },
    }));

    expect(result.stage).toBe('published');
    expect(publishCalls).toBe(1);
    const [edition] = deps.db.select().from(schema.editions).all();
    expect(edition?.status).toBe('published');
  });
});

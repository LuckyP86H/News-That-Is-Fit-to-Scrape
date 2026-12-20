// 2026-12-20 sandbox run on merged master (PR #66 + #67): the breaker rolled
// an all-failed edition back for the schedule's retry, and during the
// 2-minute backoff `pnpm status` said "running, but no worker answered the
// progress query" and the morning check would have sent "The edition run is
// stuck: no worker answered." The worker was fine; Temporal reports the next
// attempt RUNNING before it has a workflow task. The console already said
// "retrying"; this gates the CLIs' reading of the same moment against a real
// server.
import { SOURCES } from '@newsroom/core';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { describeEditionRun } from '../src/edition-runs.ts';
import { dailyEditionWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, fixtureFetch, testDeps } from './helpers.ts';

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  // createLocal: the backoff must pass in real time, and the time-skipping
  // server would skip straight over it.
  env = await TestWorkflowEnvironment.createLocal();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = new URL('../src/workflows/index.ts', import.meta.url).pathname;

describe('a run waiting out its retry backoff (2026-12-20: status called it stuck)', () => {
  test('describeEditionRun reports the next attempt, its start and the last failure, not a stuck run', async () => {
    // Case (l) of edition-workflow.test.ts: every source answers with nothing
    // new, so the breaker fails the run retryably with InsufficientStories.
    const fetchOverrides: Record<string, () => Response> = {};
    for (const s of SOURCES) {
      if (s.kind !== 'hackernews') fetchOverrides[s.feedUrl] = () => new Response(null, { status: 304 });
    }
    fetchOverrides['https://hacker-news.firebaseio.com/v0/topstories.json'] = () => Response.json([]);
    const deps = testDeps({ fetch: fixtureFetch(fetchOverrides) });
    const { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary, ...rest } =
      createActivities(deps);
    const newsroom = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'newsroom',
      workflowsPath: WORKFLOWS_PATH,
      plugins: [aiSdkTestPlugin()],
      activities: { ...rest, discardSummary },
    });
    const llm = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'llm',
      activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
    });
    const runs = Promise.all([newsroom.run(), llm.run()]);
    // The manual ID space, which findEditionRun looks up first.
    const handle = await env.client.workflow.start(dailyEditionWorkflow, {
      taskQueue: 'newsroom',
      workflowId: 'edition-2026-11-22',
      args: [{ editionDate: '2026-11-22' }],
      retry: { initialInterval: '1 hour', backoffCoefficient: 2, maximumAttempts: 2 },
    });
    try {
      // Wait for attempt 1 to fail: the next attempt's start moves into the future.
      let waitingUntil: Date | undefined;
      for (let i = 0; i < 300 && !waitingUntil; i++) {
        const at = (await handle.describe()).executionTime;
        if (at && at.getTime() > Date.now()) waitingUntil = at;
        else await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(waitingUntil).toBeDefined();

      const facts = await describeEditionRun(env.client, '2026-11-22' as never, 'America/Toronto');

      expect(facts).toMatchObject({ state: 'running', source: 'manual', workflowId: 'edition-2026-11-22' });
      if (facts?.state !== 'running') throw new Error('not running');
      expect(facts.progress).toBeUndefined();
      expect(facts.retry?.attempt).toBe(2);
      expect(facts.retry?.at).toBe(waitingUntil?.toISOString());
      expect(facts.retry?.message).toMatch(/no stories were clustered/);
    } finally {
      await handle.terminate('test over');
      newsroom.shutdown();
      llm.shutdown();
      await runs;
    }
  }, 60_000);
});

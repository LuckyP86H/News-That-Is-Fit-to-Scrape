import { fileURLToPath } from 'node:url';
import { type NewsDeskState, newsDeskQuery, scanEditionsSignal, watchTopicSignal } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { newsDeskWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, NOW, testDeps } from './helpers.ts';

// Step 10: the news-desk entity workflow — a long-lived workflow holding a
// watchlist (signals), scanning published editions via an activity, recording
// matches in queryable state, and continuing as new after a bounded number
// of signals so its history stays small.

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

/** Seeds two stories in a published edition (and one in a draft): an Nvidia story and a bakery story. */
function seedEditions(deps: ReturnType<typeof testDeps>): { nvidiaStory: number; bakeryStory: number } {
  const mk = (date: string, status: 'published' | 'draft', headline: string, summaryEn: string) => {
    const article = deps.db
      .insert(schema.articles)
      .values({
        sourceId: 'openai',
        canonicalUrl: `https://example.com/${headline.toLowerCase().replace(/[^a-z]+/g, '-')}`,
        title: headline,
        excerpt: summaryEn,
        publishedAt: NOW.toISOString(),
        firstSeenAt: NOW.toISOString(),
      })
      .returning({ id: schema.articles.id })
      .get();
    const story = deps.db
      .insert(schema.stories)
      .values({ editionDate: date, headline })
      .returning({ id: schema.stories.id })
      .get();
    deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
    deps.db
      .insert(schema.summaries)
      .values({
        storyId: story.id,
        promptVersion: 'v2',
        headlineEn: headline,
        summaryEn,
        headlineZh: headline,
        summaryZh: summaryEn,
        vocabulary: [],
        model: 'mock-model',
      })
      .run();
    deps.db
      .insert(schema.editions)
      .values({ date, status, missingSources: [], storyCount: 1 })
      .onConflictDoNothing()
      .run();
    return story.id;
  };
  const nvidiaStory = mk(
    '2026-11-22',
    'published',
    'Nvidia posts record AI revenue',
    'Nvidia reported record revenue.',
  );
  const bakeryStory = mk('2026-11-22', 'published', 'Local bakery wins a national award', 'A bakery won an award.');
  mk('2026-11-23', 'draft', 'Nvidia announces another chip', 'Nvidia in a draft edition must not match.');
  return { nvidiaStory, bakeryStory };
}

describe('scanWatchedTopics activity', () => {
  test('matches watched topics in published editions only, case-insensitively, and honours exclusions', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const { nvidiaStory } = seedEditions(deps);

    const found = await acts.scanWatchedTopics({ topics: ['NVIDIA'], excludeStoryIds: [] });
    expect(found).toEqual([
      { topic: 'nvidia', storyId: nvidiaStory, headline: 'Nvidia posts record AI revenue', editionDate: '2026-11-22' },
    ]);
    // The draft edition's Nvidia story is not scanned; an excluded story is not re-reported.
    expect(await acts.scanWatchedTopics({ topics: ['nvidia'], excludeStoryIds: [nvidiaStory] })).toEqual([]);
    expect(await acts.scanWatchedTopics({ topics: [], excludeStoryIds: [] })).toEqual([]);
  });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('newsDeskWorkflow', () => {
  test('watch signal adds a topic, a scan records the match, continue-as-new fires and state survives it', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const { nvidiaStory, bakeryStory } = seedEditions(deps);
    const {
      summarizeStory,
      checkSummary,
      discardSummary,
      checkHackerNewsArticle,
      checkVocabulary,
      ...newsroomActivities
    } = acts;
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
      activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
      maxConcurrentActivityTaskExecutions: 1,
    });
    const runs = Promise.all([newsroom.run(), llmWorker.run()]);
    const handle = await env.client.workflow.start(newsDeskWorkflow, {
      taskQueue: 'newsroom',
      workflowId: 'news-desk-test',
      args: [{ continueAfterEvents: 3 }],
    });
    try {
      const pollState = async (pred: (s: NewsDeskState) => boolean) => {
        const deadline = Date.now() + 30_000;
        let last: NewsDeskState | undefined;
        for (;;) {
          // A query issued while continue-as-new is in flight can stay
          // unresolved in the time-skipping test server; race each query
          // against a short timeout and retry instead of awaiting one
          // query forever.
          const s = await Promise.race([
            handle.query(newsDeskQuery).catch(() => undefined),
            sleep(3_000).then(() => undefined),
          ]);
          if (s) {
            last = s;
            if (pred(s)) return s;
          }
          if (Date.now() > deadline) throw new Error(`Timed out waiting for desk state; last: ${JSON.stringify(last)}`);
          await sleep(25);
        }
      };

      // 1) The watch signal adds the topic.
      await handle.signal(watchTopicSignal, { action: 'add', topic: 'Nvidia' });
      const afterWatch = await pollState((s) => s.topics.includes('Nvidia'));
      expect(afterWatch.eventsHandled).toBe(1);

      // 2) A scan records the matching published story (and not the bakery or draft stories).
      await handle.signal(scanEditionsSignal);
      const afterScan = await pollState((s) => s.lastScanMatches !== null);
      expect(afterScan.matches).toEqual([
        {
          topic: 'nvidia',
          storyId: nvidiaStory,
          headline: 'Nvidia posts record AI revenue',
          editionDate: '2026-11-22',
        },
      ]);

      // 3) The third signal reaches the threshold: continue-as-new fires and
      // the watchlist and matches survive into the next run.
      await handle.signal(watchTopicSignal, { action: 'add', topic: 'bakery' });
      const afterCan = await pollState((s) => s.generation === 1);
      expect(afterCan.topics).toEqual(['Nvidia', 'bakery']);
      expect(afterCan.matches).toHaveLength(1);
      expect(afterCan.eventsHandled).toBe(0);

      // The new run is fully alive: another scan finds the bakery story too,
      // and the Nvidia story is not duplicated (seen IDs carried over).
      await handle.signal(scanEditionsSignal);
      const afterSecondScan = await pollState((s) => s.matches.length === 2);
      expect(afterSecondScan.matches.map((m) => m.storyId).sort()).toEqual([nvidiaStory, bakeryStory].sort());

      // Removing a topic works in the new run as well.
      await handle.signal(watchTopicSignal, { action: 'remove', topic: 'NVIDIA' });
      const afterRemove = await pollState((s) => !s.topics.includes('Nvidia'));
      expect(afterRemove.topics).toEqual(['bakery']);
    } finally {
      await handle.terminate().catch(() => {});
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });

  test('a scan requested while a scan is running runs before continue-as-new', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const { nvidiaStory, bakeryStory } = seedEditions(deps);
    const {
      summarizeStory,
      checkSummary,
      discardSummary,
      checkHackerNewsArticle,
      checkVocabulary,
      ...newsroomActivities
    } = acts;
    let firstScanStarted = false;
    let scanCalls = 0;
    const spied = {
      ...newsroomActivities,
      discardSummary,
      scanWatchedTopics: async (input: { topics: string[]; excludeStoryIds?: number[] }) => {
        scanCalls++;
        if (scanCalls === 1) {
          firstScanStarted = true;
          // Hold the first scan open so the signals below land while it runs.
          await sleep(1_500);
        }
        return acts.scanWatchedTopics(input);
      },
    };
    const newsroom = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'newsroom',
      workflowsPath: WORKFLOWS_PATH,
      plugins: [aiSdkTestPlugin()],
      activities: spied,
    });
    const llmWorker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'llm',
      activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
      maxConcurrentActivityTaskExecutions: 1,
    });
    const runs = Promise.all([newsroom.run(), llmWorker.run()]);
    const handle = await env.client.workflow.start(newsDeskWorkflow, {
      taskQueue: 'newsroom',
      workflowId: 'news-desk-pending-scan-test',
      args: [{ continueAfterEvents: 4 }],
    });
    try {
      const pollState = async (pred: (s: NewsDeskState) => boolean) => {
        const deadline = Date.now() + 30_000;
        let last: NewsDeskState | undefined;
        for (;;) {
          const s = await Promise.race([
            handle.query(newsDeskQuery).catch(() => undefined),
            sleep(3_000).then(() => undefined),
          ]);
          if (s) {
            last = s;
            if (pred(s)) return s;
          }
          if (Date.now() > deadline) throw new Error(`Timed out waiting for desk state; last: ${JSON.stringify(last)}`);
          await sleep(25);
        }
      };

      await handle.signal(watchTopicSignal, { action: 'add', topic: 'Nvidia' });
      await pollState((s) => s.topics.includes('Nvidia'));
      await handle.signal(scanEditionsSignal);
      while (!firstScanStarted) await sleep(25);
      // Both signals land while the first scan (Nvidia only) is in flight;
      // the second scan reaches the continue-as-new threshold.
      await handle.signal(watchTopicSignal, { action: 'add', topic: 'bakery' });
      await handle.signal(scanEditionsSignal);

      // The pending scan runs before continue-as-new: the bakery match is
      // already recorded when generation 1 starts.
      const afterCan = await pollState((s) => s.generation === 1);
      expect(afterCan.topics).toEqual(['Nvidia', 'bakery']);
      expect(afterCan.matches.map((m) => m.storyId).sort()).toEqual([nvidiaStory, bakeryStory].sort());
      expect(scanCalls).toBe(2);
    } finally {
      await handle.terminate().catch(() => {});
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });
});

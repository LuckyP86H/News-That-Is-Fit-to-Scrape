import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deepDiveQuery } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { AiSdkPlugin } from '@temporalio/vercel-ai-sdk';
import { Worker } from '@temporalio/worker';
import { customProvider } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { deepDiveWorkflow } from '../src/workflows/index.ts';
import { NOW, testDeps } from './helpers.ts';

// Step 10: the deep-dive agent. The workflow runs the AI SDK agent loop
// through Temporal's plugin: model calls become activities automatically,
// and both tools (fetch the article page, find related stories) are
// activities too. This test's model is a scripted MockLanguageModelV4
// served through the plugin: step 1 calls fetchArticlePage, step 2 calls
// findRelatedStories, step 3 writes the briefing. Spies on the two tool
// activities pin that both were invoked as activities, and the progress
// query is read back at the end.

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

const usage = {
  inputTokens: { total: 50, noCache: 50, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

function scriptedModel(): MockLanguageModelV4 {
  let call = 0;
  return new MockLanguageModelV4({
    modelId: 'mock-model',
    doGenerate: async () => {
      call++;
      if (call === 1) {
        return {
          content: [
            {
              type: 'tool-call' as const,
              toolCallId: 'call-1',
              toolName: 'fetchArticlePage',
              input: JSON.stringify({ url: 'https://example.com/nvidia-revenue' }),
            },
          ],
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage,
          warnings: [],
        };
      }
      if (call === 2) {
        return {
          content: [{ type: 'tool-call' as const, toolCallId: 'call-2', toolName: 'findRelatedStories', input: '{}' }],
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage,
          warnings: [],
        };
      }
      return {
        content: [{ type: 'text' as const, text: 'Briefing: Nvidia revenue, in context.' }],
        finishReason: { unified: 'stop' as const, raw: undefined },
        usage,
        warnings: [],
      };
    },
  });
}

/** Like scriptedModel, but the first fetch asks for a URL that is not one of the story's sources. */
function scriptedModelWithBadUrlFirst(): MockLanguageModelV4 {
  let call = 0;
  return new MockLanguageModelV4({
    modelId: 'mock-model',
    doGenerate: async () => {
      call++;
      if (call === 1) {
        return {
          content: [
            {
              type: 'tool-call' as const,
              toolCallId: 'call-bad',
              toolName: 'fetchArticlePage',
              input: JSON.stringify({ url: 'https://example.com/not-a-source' }),
            },
          ],
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage,
          warnings: [],
        };
      }
      if (call === 2) {
        return {
          content: [
            {
              type: 'tool-call' as const,
              toolCallId: 'call-1',
              toolName: 'fetchArticlePage',
              input: JSON.stringify({ url: 'https://example.com/nvidia-revenue' }),
            },
          ],
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage,
          warnings: [],
        };
      }
      if (call === 3) {
        return {
          content: [{ type: 'tool-call' as const, toolCallId: 'call-2', toolName: 'findRelatedStories', input: '{}' }],
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage,
          warnings: [],
        };
      }
      return {
        content: [{ type: 'text' as const, text: 'Briefing: Nvidia revenue, in context.' }],
        finishReason: { unified: 'stop' as const, raw: undefined },
        usage,
        warnings: [],
      };
    },
  });
}

/** Seeds one story with a summary and a related story, all in one published edition. */
function seedStories(deps: ReturnType<typeof testDeps>): number {
  const mk = (headline: string, url: string) => {
    const article = deps.db
      .insert(schema.articles)
      .values({
        sourceId: 'openai',
        canonicalUrl: url,
        title: headline,
        excerpt: 'Excerpt.',
        publishedAt: NOW.toISOString(),
        firstSeenAt: NOW.toISOString(),
      })
      .returning({ id: schema.articles.id })
      .get();
    const story = deps.db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-22', headline })
      .returning({ id: schema.stories.id })
      .get();
    deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
    deps.db
      .insert(schema.summaries)
      .values({
        storyId: story.id,
        promptVersion: 'v2',
        headlineEn: headline,
        summaryEn: 'A summary.',
        headlineZh: headline,
        summaryZh: '摘要。',
        vocabulary: [],
        model: 'mock-model',
      })
      .run();
    return story.id;
  };
  const main = mk('Nvidia posts record revenue', 'https://example.com/nvidia-revenue');
  mk('Nvidia revenue beats every forecast', 'https://example.com/nvidia-forecast');
  deps.db
    .insert(schema.editions)
    .values({ date: '2026-11-22', status: 'published', missingSources: [], storyCount: 2 })
    .run();
  return main;
}

describe('deepDiveWorkflow (Step 10)', () => {
  test('both tools are invoked as activities, progress advances, and the briefing is stored', async () => {
    const deps = testDeps({
      fetch: (async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === 'https://example.com/nvidia-revenue') {
          return new Response('<html><body><p>Nvidia said revenue reached a record.</p></body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch,
    });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStories(deps);

    const toolCallsSeen: string[] = [];
    const {
      summarizeStory,
      checkSummary,
      discardSummary,
      checkHackerNewsArticle,
      checkVocabulary,
      ...newsroomActivities
    } = acts;
    const spied = {
      ...newsroomActivities,
      fetchArticlePage: async (input: { url: string }) => {
        toolCallsSeen.push('fetchArticlePage');
        return acts.fetchArticlePage(input);
      },
      findRelatedStories: async (input: { storyId: number }) => {
        toolCallsSeen.push('findRelatedStories');
        // Slow on purpose: the mid-run progress poll below needs a window in
        // which step 1 has finished but the run has not.
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return acts.findRelatedStories(input);
      },
    };
    const provider = customProvider({ languageModels: { 'mock-model': scriptedModel() } });
    // One plugin instance on both workers, as in main.ts: the workflow routes
    // invokeModel to the llm queue, so the llm worker serves the model calls.
    const plugin = new AiSdkPlugin({ modelProvider: provider });
    const newsroom = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'newsroom',
      workflowsPath: WORKFLOWS_PATH,
      activities: spied,
      plugins: [plugin],
    });
    const llmWorker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'llm',
      activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
      plugins: [plugin],
      maxConcurrentActivityTaskExecutions: 1,
    });
    const runs = Promise.all([newsroom.run(), llmWorker.run()]);
    try {
      const handle = await env.client.workflow.start(deepDiveWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'deep-dive-test',
        args: [{ storyId, modelId: 'mock-model' }],
      });
      // Mid-run progress: poll the query while the run is in flight and keep
      // every snapshot — the step count must advance during the run (via
      // onStepFinish), not only appear at the end.
      const snapshots: { stage: string; steps: number }[] = [];
      const resultPromise = handle.result();
      let settled = false;
      void resultPromise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      while (!settled) {
        try {
          const p = await handle.query(deepDiveQuery);
          snapshots.push({ stage: p.stage, steps: p.steps });
        } catch {
          // Query can race workflow start; keep polling.
        }
        if (!settled) await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const result = await resultPromise;
      expect(snapshots.some((s) => s.stage === 'researching' && s.steps >= 1)).toBe(true);
      expect(result.stage).toBe('done');
      expect(result.result).toBe('Briefing: Nvidia revenue, in context.');
      expect(result.steps).toBeGreaterThanOrEqual(3);
      // Both tools ran, as activities, in the model's chosen order.
      expect(toolCallsSeen).toEqual(['fetchArticlePage', 'findRelatedStories']);
      expect(result.toolCalls).toEqual(['fetchArticlePage', 'findRelatedStories']);
      // Progress query on the completed run shows the final state.
      const progress = await handle.query(deepDiveQuery);
      expect(progress.stage).toBe('done');
      expect(progress.steps).toBe(result.steps);
      // Model calls went to the llm queue (plan Section 4.4: one model call
      // at a time), not the workflow's own queue.
      const history = await handle.fetchHistory();
      const modelQueues = (history.events ?? [])
        .map((e) => e.activityTaskScheduledEventAttributes)
        .filter((a) => a?.activityType?.name === 'invokeModel')
        .map((a) => a?.taskQueue?.name);
      expect(modelQueues.length).toBeGreaterThan(0);
      expect(modelQueues.every((q) => q === 'llm')).toBe(true);
      // The briefing is stored where the console can show it.
      expect(existsSync(result.path)).toBe(true);
      expect(readFileSync(result.path, 'utf8')).toBe('Briefing: Nvidia revenue, in context.');
      expect(result.path).toBe(join(deps.dataDir, 'deep-dives', `story-${storyId}.md`));
    } finally {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });

  test('a fetch for a non-source URL is refused in workflow code and never reaches the activity', async () => {
    const deps = testDeps({
      fetch: (async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === 'https://example.com/nvidia-revenue') {
          return new Response('<html><body><p>Nvidia said revenue reached a record.</p></body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch,
    });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStories(deps);

    const toolCallsSeen: string[] = [];
    const {
      summarizeStory,
      checkSummary,
      discardSummary,
      checkHackerNewsArticle,
      checkVocabulary,
      ...newsroomActivities
    } = acts;
    const spied = {
      ...newsroomActivities,
      fetchArticlePage: async (input: { url: string }) => {
        toolCallsSeen.push('fetchArticlePage');
        return acts.fetchArticlePage(input);
      },
      findRelatedStories: async (input: { storyId: number }) => {
        toolCallsSeen.push('findRelatedStories');
        return acts.findRelatedStories(input);
      },
    };
    const provider = customProvider({ languageModels: { 'mock-model': scriptedModelWithBadUrlFirst() } });
    const plugin = new AiSdkPlugin({ modelProvider: provider });
    const newsroom = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'newsroom',
      workflowsPath: WORKFLOWS_PATH,
      activities: spied,
      plugins: [plugin],
    });
    const llmWorker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'llm',
      activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
      plugins: [plugin],
      maxConcurrentActivityTaskExecutions: 1,
    });
    const runs = Promise.all([newsroom.run(), llmWorker.run()]);
    try {
      const result = await env.client.workflow.execute(deepDiveWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'deep-dive-bad-url-test',
        args: [{ storyId, modelId: 'mock-model' }],
      });
      expect(result.stage).toBe('done');
      // The model asked for the bad URL first, but only the real source
      // fetch and the related-stories lookup reached activities.
      expect(result.toolCalls).toEqual(['fetchArticlePage', 'fetchArticlePage', 'findRelatedStories']);
      expect(toolCallsSeen).toEqual(['fetchArticlePage', 'findRelatedStories']);
    } finally {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });

  test('the research activities work on their own: page fetch strips HTML, related stories rank by headline overlap', async () => {
    const deps = testDeps({
      fetch: (async () =>
        new Response('<html><head><style>x{}</style></head><body><p>Hello <b>world</b>.</p></body></html>', {
          status: 200,
        })) as typeof fetch,
    });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStories(deps);
    const page = await acts.fetchArticlePage({ url: 'https://example.com/nvidia-revenue' });
    expect(page.text).toBe('Hello world.');
    const related = await acts.findRelatedStories({ storyId });
    expect(related).toHaveLength(1);
    expect(related[0]?.headline).toBe('Nvidia revenue beats every forecast');
    const ctx = await acts.getStoryForDeepDive({ storyId });
    expect(ctx.headline).toBe('Nvidia posts record revenue');
    expect(ctx.sources[0]?.url).toBe('https://example.com/nvidia-revenue');
  });
});

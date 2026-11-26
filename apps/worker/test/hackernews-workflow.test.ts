import { fileURLToPath } from 'node:url';
import { schema } from '@newsroom/core/db';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { MockLanguageModelV4 } from 'ai/test';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { dailyEditionWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, CHECK_OK, fixtureFetch, GOOD_SUMMARY, mockModel, testDeps } from './helpers.ts';

// Step 10, workflow level: a Hacker News story the relevance check rejects
// does not reach the edition — it is deleted before clustering, so no story
// is ever formed from it — while an AI story from HN is clustered, summarized
// and published like any other source's story.

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

/** HN serves two items here: one AI story (kept) and one hiking story (filtered out). */
function hnFetch(): typeof fetch {
  const base = fixtureFetch();
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === 'https://hacker-news.firebaseio.com/v0/topstories.json') {
      return Response.json([201, 202]);
    }
    if (url === 'https://hacker-news.firebaseio.com/v0/item/201.json') {
      return Response.json({
        id: 201,
        type: 'story',
        title: 'Anthropic ships a new AI coding model',
        url: 'https://example.com/anthropic-ai-coding-model',
        text: 'A model for coding.',
        time: 1795341600,
      });
    }
    if (url === 'https://hacker-news.firebaseio.com/v0/item/202.json') {
      return Response.json({
        id: 202,
        type: 'story',
        title: 'A new hiking trail opens in Vermont',
        url: 'https://example.com/vermont-hiking-trail',
        text: 'A trail for hikers.',
        time: 1795341600,
      });
    }
    return base(input as string, init);
  }) as typeof fetch;
}

describe('dailyEditionWorkflow Hacker News filter (Step 10)', () => {
  test('a non-AI HN story does not reach the edition; the AI HN story does', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const check = mockModel(CHECK_OK);
    const yes = mockModel('yes');
    const no = mockModel('no');
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) return check.doStream(options);
        if (prompt.includes('relevance filter')) {
          return prompt.includes('hiking') ? no.doStream(options) : yes.doStream(options);
        }
        return summary.doStream(options);
      },
    });
    const deps: ActivityDeps = testDeps({ fetch: hnFetch(), model });
    const { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, ...newsroomActivities } =
      createActivities(deps);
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
    try {
      const result = await env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-hackernews-filter-test',
        args: [{ editionDate: '2026-11-22' }],
      });
      expect(result.stage).toBe('published');

      // The hiking article was deleted by the relevance check before clustering.
      const articles = deps.db.select().from(schema.articles).all();
      expect(articles.some((a) => a.title.includes('hiking'))).toBe(false);
      // No story was ever formed from it.
      const stories = deps.db.select().from(schema.stories).all();
      expect(stories.some((s) => s.headline.includes('hiking'))).toBe(false);
      // The AI HN story survived, was clustered and summarized.
      const aiArticle = articles.find((a) => a.title.includes('Anthropic'));
      expect(aiArticle).toBeDefined();
      const links = deps.db.select().from(schema.storyArticles).all();
      expect(links.some((l) => l.articleId === aiArticle?.id)).toBe(true);
      // Both HN candidates went through the relevance check.
      const filterCalls = deps.db
        .select()
        .from(schema.llmCalls)
        .all()
        .filter((c) => c.purpose === 'hn-filter');
      expect(filterCalls).toHaveLength(2);
      expect(filterCalls.every((c) => c.ok)).toBe(true);
    } finally {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });

  test('a relevance check that keeps failing is treated as a no: article discarded, edition still publishes', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const check = mockModel(CHECK_OK);
    const yes = mockModel('yes');
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) return check.doStream(options);
        if (prompt.includes('relevance filter')) return yes.doStream(options);
        return summary.doStream(options);
      },
    });
    const deps: ActivityDeps = testDeps({ fetch: hnFetch(), model });
    const { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, ...newsroomActivities } =
      createActivities(deps);
    // The hiking article's check throws on every attempt (retries exhaust);
    // the AI article's check runs normally.
    const flakyCheck = async ({ articleId }: { articleId: number }) => {
      const article = deps.db.select().from(schema.articles).where(eq(schema.articles.id, articleId)).get();
      if (article?.title.includes('hiking')) throw new Error('model unavailable');
      return checkHackerNewsArticle({ articleId });
    };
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
      activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle: flakyCheck },
      maxConcurrentActivityTaskExecutions: 1,
    });
    const runs = Promise.all([newsroom.run(), llmWorker.run()]);
    try {
      const result = await env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-hackernews-flaky-check-test',
        args: [{ editionDate: '2026-11-22' }],
      });
      // One flaky check did not fail the edition.
      expect(result.stage).toBe('published');
      // The unchecked article was discarded by the workflow, not clustered.
      const articles = deps.db.select().from(schema.articles).all();
      expect(articles.some((a) => a.title.includes('hiking'))).toBe(false);
      const stories = deps.db.select().from(schema.stories).all();
      expect(stories.some((s) => s.headline.includes('hiking'))).toBe(false);
      // The checked AI story went through as usual.
      const aiArticle = articles.find((a) => a.title.includes('Anthropic'));
      expect(aiArticle).toBeDefined();
      const links = deps.db.select().from(schema.storyArticles).all();
      expect(links.some((l) => l.articleId === aiArticle?.id)).toBe(true);
    } finally {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });

  test('a failed check whose discard also fails fails the edition instead of wedging it', async () => {
    const deps: ActivityDeps = testDeps({ fetch: hnFetch() });
    const acts = createActivities(deps);
    const newsroom = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'newsroom',
      workflowsPath: WORKFLOWS_PATH,
      plugins: [aiSdkTestPlugin()],
      activities: {
        ...acts,
        discardHackerNewsArticle: async () => {
          throw new Error('discard down');
        },
      },
    });
    const llmWorker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'llm',
      activities: {
        summarizeStory: acts.summarizeStory,
        checkSummary: acts.checkSummary,
        discardSummary: acts.discardSummary,
        checkHackerNewsArticle: async () => {
          throw new Error('model unavailable');
        },
      },
      maxConcurrentActivityTaskExecutions: 1,
    });
    const runs = Promise.all([newsroom.run(), llmWorker.run()]);
    try {
      const handle = await env.client.workflow.start(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-hackernews-discard-failed-test',
        args: [{ editionDate: '2026-11-22' }],
      });
      // The workflow must reach FAILED: a plain Error here would be a
      // workflow task failure retried forever, leaving the edition RUNNING.
      await expect(handle.result()).rejects.toThrow('Workflow execution failed');
      const desc = await handle.describe();
      expect(desc.status.name).toBe('FAILED');
    } finally {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });
});

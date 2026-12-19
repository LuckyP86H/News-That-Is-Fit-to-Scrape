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
// does not reach the edition — its 'no' verdict is recorded and clustering
// never groups it, so no story is ever formed from it (the article row
// itself is kept) — while an AI story from HN is clustered, summarized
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
      const result = await env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-hackernews-filter-test',
        args: [{ editionDate: '2026-11-22' }],
      });
      expect(result.stage).toBe('published');

      // The hiking article was NOT deleted: its 'no' verdict is recorded,
      // and that verdict is what kept it out of clustering.
      const articles = deps.db.select().from(schema.articles).all();
      const hiking = articles.find((a) => a.title.includes('hiking'));
      expect(hiking).toBeDefined();
      const verdicts = deps.db.select().from(schema.hnVerdicts).all();
      expect(verdicts.find((v) => v.canonicalUrl === 'https://example.com/vermont-hiking-trail')?.verdict).toBe('no');
      expect(verdicts.find((v) => v.canonicalUrl === 'https://example.com/anthropic-ai-coding-model')?.verdict).toBe(
        'yes',
      );
      // No story was ever formed from it.
      const stories = deps.db.select().from(schema.stories).all();
      expect(stories.some((s) => s.headline.includes('hiking'))).toBe(false);
      const storyLinks = deps.db.select().from(schema.storyArticles).all();
      expect(storyLinks.some((l) => l.articleId === hiking?.id)).toBe(false);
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

  test('a relevance check that keeps failing leaves the article verdictless: excluded, still present, edition still publishes', async () => {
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
    const {
      summarizeStory,
      checkSummary,
      discardSummary,
      checkHackerNewsArticle,
      checkVocabulary,
      ...newsroomActivities
    } = createActivities(deps);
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
      activities: { ...newsroomActivities, discardSummary },
    });
    const llmWorker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: 'llm',
      activities: { summarizeStory, checkSummary, discardSummary, checkVocabulary, checkHackerNewsArticle: flakyCheck },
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
      // The unchecked article is still present but verdictless — and a
      // verdictless HN article is unclusterable, so no story formed from it.
      // (It stays a candidate: the next edition will offer it for a check
      // again, which the activity-level tests pin.)
      const articles = deps.db.select().from(schema.articles).all();
      const hiking = articles.find((a) => a.title.includes('hiking'));
      expect(hiking).toBeDefined();
      expect(
        deps.db
          .select()
          .from(schema.hnVerdicts)
          .all()
          .some((v) => v.canonicalUrl === 'https://example.com/vermont-hiking-trail'),
      ).toBe(false);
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

  test('when every relevance check fails, the edition still completes: HN articles present but unclustered, no discard step', async () => {
    // The redesign removed the workflow's discard fan-out and its
    // fail-the-edition throw: a failed check simply leaves its article
    // verdictless, and a verdictless HN article cannot be clustered. This
    // test replaces the old discard-failure test, which pinned the removed
    // behaviour (edition FAILED when a post-check discard failed).
    const deps: ActivityDeps = testDeps({ fetch: hnFetch() });
    const acts = createActivities(deps);
    const { summarizeStory, checkSummary, discardSummary, checkVocabulary, ...newsroomActivities } = acts;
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
      activities: {
        summarizeStory,
        checkSummary,
        discardSummary,
        checkVocabulary,
        checkHackerNewsArticle: async () => {
          throw new Error('model unavailable');
        },
      },
      maxConcurrentActivityTaskExecutions: 1,
    });
    const runs = Promise.all([newsroom.run(), llmWorker.run()]);
    try {
      const result = await env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-hackernews-all-checks-fail-test',
        args: [{ editionDate: '2026-11-22' }],
      });
      // The edition completes and publishes (on the other sources' stories).
      expect(result.stage).toBe('published');
      // Both HN articles are still in the database, verdictless…
      const articles = deps.db.select().from(schema.articles).all();
      expect(articles.some((a) => a.title.includes('Anthropic'))).toBe(true);
      expect(articles.some((a) => a.title.includes('hiking'))).toBe(true);
      expect(deps.db.select().from(schema.hnVerdicts).all()).toHaveLength(0);
      // …and neither was clustered into a story.
      const hnIds = new Set(articles.filter((a) => a.sourceId === 'hackernews').map((a) => a.id));
      const links = deps.db.select().from(schema.storyArticles).all();
      expect(links.some((l) => hnIds.has(l.articleId))).toBe(false);
    } finally {
      newsroom.shutdown();
      llmWorker.shutdown();
      await runs;
    }
  });
});

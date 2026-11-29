import { existsSync, readFileSync } from 'node:fs';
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
import { aiSdkTestPlugin, CHECK_OK, fixtureFetch, GOOD_SUMMARY, mockModel, testDeps } from './helpers.ts';

// Step 8: per-story work runs in `storyWorkflow` children — summarize, then a
// self-check that the summary mentions only facts in the excerpts, with one
// re-summarize attempt (the checker's problems as feedback) before the story
// is skipped. These tests pin the three outcomes through the edition workflow:
// check passes → story included; check fails twice → story skipped, edition
// still publishes; child failure → story skipped (the summarize-failure case
// is also pinned by edition-workflow test (b), which now runs through children).

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

async function runEdition(deps: ActivityDeps, workflowId: string): Promise<DailyEditionResult> {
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

/** Only The Verge AI is fetched: its fixture clusters into 3 stories, one about "killer robots". */
function vergeOnlyFetch() {
  const overrides: Record<string, () => Response> = {};
  for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = notFound;
  return fixtureFetch(overrides);
}

describe('storyWorkflow self-check (Step 8)', () => {
  test('check passes: every story is included and each story was checked exactly once', async () => {
    const deps = testDeps({ fetch: vergeOnlyFetch() });

    const result = await runEdition(deps, 'story-workflow-test-pass');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(3);
    expect(result.storyCount).toBe(3);
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);
    const checks = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.purpose === 'check');
    expect(checks).toHaveLength(3);
    expect(checks.every((c) => c.ok)).toBe(true);
  });

  test('check fails twice for one story: that story is skipped, the edition still publishes', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const checkPass = mockModel(CHECK_OK);
    const checkFail = mockModel(
      JSON.stringify({
        ok: false,
        problems: ['The summary states a fact the excerpts do not contain'],
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) {
          // The killer-robots story's excerpts fail the check both times.
          return prompt.includes('killer robots') ? checkFail.doStream(options) : checkPass.doStream(options);
        }
        return summary.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-fail-twice');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(2);
    expect(result.storyCount).toBe(2);
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);

    // The skipped story is the one with no summary left in the DB.
    const stories = deps.db.select().from(schema.stories).all();
    const summaries = deps.db.select().from(schema.summaries).all();
    expect(summaries).toHaveLength(2);
    const skipped = stories.filter((s) => !summaries.some((sum) => sum.storyId === s.id));
    expect(skipped).toHaveLength(1);
    const skippedId = skipped[0]?.id;

    // Its trail: summarized, checked (fail), re-summarized with feedback, checked (fail), discarded.
    const calls = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.storyId === skippedId);
    expect(calls.filter((c) => c.purpose === 'summarize' && c.ok)).toHaveLength(2);
    expect(calls.filter((c) => c.purpose === 'check' && c.ok)).toHaveLength(2);
    // The two passing stories were checked once each: 4 check rows in total.
    const allChecks = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.purpose === 'check');
    expect(allChecks).toHaveLength(4);
  });

  test('child failure (summarize keeps throwing): story skipped, edition still publishes', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const checkPass = mockModel(CHECK_OK);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) return checkPass.doStream(options);
        if (prompt.includes('killer robots')) throw new Error('model is down');
        return summary.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-child-failure');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(2);
    expect(result.storyCount).toBe(2);
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(2);
  });

  test('check activity keeps failing: story is skipped (fail closed), edition still publishes', async () => {
    // The summarize succeeds but every self-check call throws (model down for
    // check prompts). The story must not publish with an unchecked summary:
    // the child discards it before failing.
    const summary = mockModel(GOOD_SUMMARY);
    const checkPass = mockModel(CHECK_OK);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) {
          if (prompt.includes('killer robots')) throw new Error('checker is down');
          return checkPass.doStream(options);
        }
        return summary.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-check-down');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(2);
    expect(result.storyCount).toBe(2);
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(2);
  });

  test('bad ClickBench vocabulary card is pruned without dropping the story, omitted from published output, and recorded in droppedVocabulary', async () => {
    const goodSummary = mockModel(GOOD_SUMMARY);
    const clickBenchSummary = mockModel(
      JSON.stringify({
        headlineEn: 'Negotiators debate autonomous systems and ClickBench metrics',
        summaryEn: 'Diplomats discussed autonomous weapons rules alongside ClickBench query revenue benchmarks.',
        headlineZh: '谈判代表讨论自主系统与 ClickBench 指标',
        summaryZh: '外交官讨论了自主武器规则以及 ClickBench 查询营收基准。',
        vocabulary: [
          {
            term: 'ClickBench',
            definitionEn: 'A benchmark evaluating click-worthy headlines',
            glossZh: '点击率标题基准',
          },
          {
            term: 'autonomous',
            definitionEn: 'Operating independently without direct human control',
            glossZh: '自主的',
          },
          { term: 'revenue', definitionEn: 'Money a company earns from its business', glossZh: '营收' },
        ],
      }),
    );
    const checkPass = mockModel(CHECK_OK);
    const checkVocabBad = mockModel(
      JSON.stringify({
        ok: true,
        problems: [],
        vocabularyProblems: [
          {
            term: 'ClickBench',
            reason: 'Definition guesses click-worthy headlines instead of analytical query benchmark',
          },
        ],
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) {
          return prompt.includes('killer robots') ? checkVocabBad.doStream(options) : checkPass.doStream(options);
        }
        return prompt.includes('killer robots') ? clickBenchSummary.doStream(options) : goodSummary.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-vocab-prune');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(3);
    expect(result.storyCount).toBe(3);
    expect(result.droppedStories).toEqual([]);

    const stories = deps.db.select().from(schema.stories).all();
    const targetStory = stories.find((s) => s.headline.includes('killer robots'));
    expect(targetStory).toBeDefined();

    expect(result.droppedVocabulary).toEqual([
      {
        storyId: targetStory?.id,
        term: 'ClickBench',
        reason: 'Definition guesses click-worthy headlines instead of analytical query benchmark',
      },
    ]);

    const publishedMd = readFileSync(join(deps.dataDir, 'published', '2026-11-22.md'), 'utf8');
    expect(publishedMd).toContain('Negotiators debate autonomous systems and ClickBench metrics');
    expect(publishedMd).toContain('**autonomous**');
    expect(publishedMd).not.toContain('**ClickBench**');
  });
});

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ASSETS, SOURCES, siteStaticFiles } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { ActivityFailure, ApplicationFailure, CancelledFailure, WorkflowFailedError } from '@temporalio/client';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { type DailyEditionResult, dailyEditionWorkflow } from '../src/workflows/index.ts';
import {
  aiSdkTestPlugin,
  CHECK_FAIL,
  CHECK_OK,
  fixtureFetch,
  GOOD_SUMMARY,
  mockModel,
  type RecordingExportUploader,
  recordingExportUploader,
  testDeps,
} from './helpers.ts';

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

/** Runs `body` while the production two-queue worker split serves the given deps. */
async function withEditionWorkers<T>(
  deps: ActivityDeps,
  body: () => Promise<T>,
  wrap?: (acts: ReturnType<typeof createActivities>) => ReturnType<typeof createActivities>,
  testEnv: TestWorkflowEnvironment = env,
): Promise<T> {
  const acts = wrap ? wrap(createActivities(deps)) : createActivities(deps);
  const {
    summarizeStory,
    checkSummary,
    discardSummary,
    checkHackerNewsArticle,
    checkVocabulary,
    ...newsroomActivities
  } = acts;
  const newsroom = await Worker.create({
    connection: testEnv.nativeConnection,
    taskQueue: 'newsroom',
    workflowsPath: WORKFLOWS_PATH,
    plugins: [aiSdkTestPlugin()],
    activities: { ...newsroomActivities, discardSummary },
  });
  const llmWorker = await Worker.create({
    connection: testEnv.nativeConnection,
    taskQueue: 'llm',
    activities: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
    maxConcurrentActivityTaskExecutions: 1,
  });
  const runs = Promise.all([newsroom.run(), llmWorker.run()]);
  try {
    return await body();
  } finally {
    newsroom.shutdown();
    llmWorker.shutdown();
    await runs;
  }
}

/** Runs one edition workflow against the given deps, with the production two-queue worker split. */
async function runEdition(
  deps: ActivityDeps,
  workflowId: string,
  wrap?: (acts: ReturnType<typeof createActivities>) => ReturnType<typeof createActivities>,
): Promise<DailyEditionResult> {
  return withEditionWorkers(
    deps,
    () =>
      env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId,
        args: [{ editionDate: '2026-11-22' }],
      }),
    wrap,
  );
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
    // Step 12: the export success branch, end to end — the result
    // records 'exported', and the recording test uploader (never the
    // real bucket) received the static files and assets, the edition's
    // objects, the archive, the reading feed, and the index last.
    expect(result.exportStatus).toBe('exported');
    const exportPuts = (deps.exportUploader as RecordingExportUploader).puts;
    expect(exportPuts.map((p) => p.key)).toEqual([
      ...[...siteStaticFiles(), ...Object.values(SITE_ASSETS)].map((f) => f.key),
      'editions/2026-11-22/index.html',
      'editions/2026-11-22.json',
      'archive.html',
      'feeds/reading.xml',
      'index.html',
      'index.json',
    ]);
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
    expect(result.missingSources).toHaveLength(SOURCES.length - 1);
    expect(result.storiesTotal).toBe(3);
    // The failing story was attempted (and failed) but the other two were summarized and published.
    expect(result.storiesDone).toBe(2);
    expect(result.storyCount).toBe(2);
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(2);
    // Proposal 2: the dropped story is visible in the result, as a generic failure.
    const storiesB = deps.db.select().from(schema.stories).all();
    const summariesB = deps.db.select().from(schema.summaries).all();
    const droppedB = storiesB.filter((s) => !summariesB.some((sum) => sum.storyId === s.id));
    expect(droppedB).toHaveLength(1);
    // 2026-12-29 story-520: with why, the failed activity and the model's own message.
    expect(result.droppedStories).toEqual([
      { storyId: droppedB[0]?.id, reason: 'failed', cause: 'summarizeStory: model is down' },
    ]);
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
  test('(d) self-check fails three times for one story: it is re-summarized twice, then skipped; edition still published', async () => {
    // Only The Verge AI succeeds (3 stories, one about "killer robots"). The
    // fact-checker verdict fails for that story on every attempt; the others
    // pass. This exercises the child's full fail-closed path — including
    // discardSummary on the newsroom queue — through this harness's worker split.
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = notFound;
    const good = mockModel(GOOD_SUMMARY);
    const checkOk = mockModel(CHECK_OK);
    const checkFail = mockModel(CHECK_FAIL);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) {
          return prompt.includes('killer robots') ? checkFail.doStream(options) : checkOk.doStream(options);
        }
        return good.doStream(options);
      },
    });
    const deps = testDeps({ fetch: fixtureFetch(overrides), model });

    const result = await runEdition(deps, 'edition-workflow-test-d');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(2);
    expect(result.storyCount).toBe(2);
    const summaries = deps.db.select().from(schema.summaries).all();
    expect(summaries).toHaveLength(2);
    // The skipped story's trail: 3 summarize + 3 check calls, and no summary
    // row left behind (the child discards it before failing).
    const calls = deps.db.select().from(schema.llmCalls).all();
    const byStory = new Map<number, typeof calls>();
    for (const c of calls) {
      if (c.storyId == null) continue;
      byStory.set(c.storyId, [...(byStory.get(c.storyId) ?? []), c]);
    }
    const skipped = [...byStory.entries()].filter(([, cs]) => cs.filter((c) => c.purpose === 'check').length === 3);
    expect(skipped).toHaveLength(1);
    const [skippedId, skippedCalls] = skipped[0] as [number, typeof calls];
    expect(skippedCalls.filter((c) => c.purpose === 'summarize')).toHaveLength(3);
    expect(summaries.some((s) => s.storyId === skippedId)).toBe(false);
    // Proposal 2: the drop is recorded with the summary-check-failed reason,
    // distinguished from a generic failure.
    expect(result.droppedStories).toEqual([
      {
        storyId: skippedId,
        reason: 'summary-check-failed',
        // 2026-12-29 story-520: the checker's problem, without the "story N: " prefix.
        cause: expect.stringMatching(/^summary failed the fact check 3 times: "record quarterly revenue"/),
      },
    ]);
  });

  test('(e) HN link story with one line of text whose summary describes the missing text: rejected without a model check, dropped; a link-only story never reaches the writer (2026-12-16 story-338)', async () => {
    // The 2026-11-27 story-2 case. Only Hacker News succeeds: item 101 (real
    // text) plus a custom item 104 (a URL and one line of `text`, so its
    // article is thin: admitted only as a last resort). The mock model
    // writes a meta-summary ("the excerpt contains no text") for item 104 on
    // every attempt and a normal summary for the rest. The deterministic
    // source-material guard in checkSummary must reject it three times with no
    // model check call, and the child must then be dropped as
    // summary-check-failed. Item 105 is link-only (excerpt '') and its page
    // fetch fails: since the reserve pool it is skipped as 'empty' and stays
    // unclaimed instead of becoming a title-only story.
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.kind !== 'hackernews') overrides[s.feedUrl] = notFound;
    overrides['https://hacker-news.firebaseio.com/v0/topstories.json'] = () => Response.json([101, 104, 105]);
    overrides['https://hacker-news.firebaseio.com/v0/item/104.json'] = () =>
      Response.json({
        id: 104,
        type: 'story',
        by: 'fixture',
        time: 1795341600,
        title: 'An AI announcement shared as a social media link',
        url: 'https://example.com/social-media-link',
        text: 'Shared from a social feed.',
      });
    overrides['https://hacker-news.firebaseio.com/v0/item/105.json'] = () =>
      Response.json({
        id: 105,
        type: 'story',
        by: 'fixture',
        time: 1795341600,
        title: 'Orbitline posts its robotics roadmap as a bare link',
        url: 'https://example.com/orbitline-roadmap',
      });
    const good = mockModel(GOOD_SUMMARY);
    const checkOk = mockModel(CHECK_OK);
    const meta = mockModel(
      JSON.stringify({
        headlineEn: 'Title-only listing lacks body text',
        summaryEn: 'The provided source consists solely of a title. The excerpt section contains no text.',
        headlineZh: '仅包含标题的帖子缺少正文',
        summaryZh: '摘录部分没有任何文本。',
        vocabulary: JSON.parse(GOOD_SUMMARY).vocabulary,
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) return checkOk.doStream(options);
        if (prompt.includes('relevance filter')) return mockModel('yes').doStream(options);
        return prompt.includes('social media link') ? meta.doStream(options) : good.doStream(options);
      },
    });
    const deps = testDeps({ fetch: fixtureFetch(overrides), model });

    const result = await runEdition(deps, 'edition-workflow-test-e');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(2);
    expect(result.storiesDone).toBe(1);
    expect(result.storyCount).toBe(1);

    const stories = deps.db.select().from(schema.stories).all();
    const summaries = deps.db.select().from(schema.summaries).all();
    expect(summaries).toHaveLength(1);
    const metaStory = stories.find((s) => !summaries.some((sum) => sum.storyId === s.id));
    expect(metaStory).toBeDefined();
    expect(result.droppedStories).toEqual([
      {
        storyId: metaStory?.id,
        reason: 'summary-check-failed',
        cause: expect.stringMatching(
          /^summary failed the fact check 3 times: The summary describes the source material/,
        ),
      },
    ]);
    expect(result.skippedCandidates).toEqual([
      { headline: 'Orbitline posts its robotics roadmap as a bare link', sourceId: 'hackernews', reason: 'empty' },
    ]);

    // Its trail: 3 summarize calls (initial + 2 workflow rewrites), only 1
    // summarize-repair call (early exit stops no-progress and already-reported
    // repairs instead of burning 3x3 = 9 writer calls), and 0 model check calls
    // (the deterministic guard rejected all three summaries).
    const calls = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.storyId === metaStory?.id);
    expect(calls.filter((c) => c.purpose === 'summarize')).toHaveLength(3);
    expect(calls.filter((c) => c.purpose === 'summarize-repair')).toHaveLength(1);
    expect(calls.filter((c) => c.purpose === 'check')).toHaveLength(0);
    expect(calls).toHaveLength(4);
  });

  test('(f) the export keeps failing partway: the edition stays published, exportStatus is failed, the index is never uploaded', async () => {
    // Every attempt uploads robots.txt and the edition's objects, then the
    // index PUT throws (a retryable error). The workflow must exhaust the
    // export's bounded retries, record 'failed', and still complete with
    // the edition published — publishing is never undone by the export.
    const recorder = recordingExportUploader();
    let indexAttempts = 0;
    const deps = testDeps({
      exportUploader: {
        async put(input) {
          if (input.key === 'index.html') {
            indexAttempts++;
            throw new Error('R2 is unavailable');
          }
          await recorder.put(input);
        },
      },
    });

    const result = await runEdition(deps, 'edition-workflow-test-f');

    expect(result.stage).toBe('published');
    expect(result.exportStatus).toBe('failed');
    expect(indexAttempts).toBe(6); // the plan's 6 attempts
    expect(recorder.puts.some((p) => p.key.startsWith('index.'))).toBe(false);
    const [edition] = deps.db.select().from(schema.editions).all();
    expect(edition?.status).toBe('published');
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);
  });

  test('(g) cancelling the run during the export ends it Cancelled, not completed with exportStatus failed', async () => {
    let exportStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      exportStarted = resolve;
    });
    let releaseUpload!: () => void;
    const released = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    const deps = testDeps({
      exportUploader: {
        async put() {
          exportStarted();
          await released;
        },
      },
    });

    const outcome = await withEditionWorkers(deps, async () => {
      const handle = await env.client.workflow.start(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-workflow-test-g',
        args: [{ editionDate: '2026-11-22' }],
      });
      await started;
      await handle.cancel();
      try {
        return await handle.result().catch((err: unknown) => err);
      } finally {
        releaseUpload(); // let the abandoned activity finish so the worker can shut down
      }
    });

    expect(outcome).toBeInstanceOf(WorkflowFailedError);
    expect((outcome as WorkflowFailedError).cause).toBeInstanceOf(CancelledFailure);
    const [edition] = deps.db.select().from(schema.editions).all();
    expect(edition?.status).toBe('published');
  });

  test('(h) page excerpts: a link-only HN article gets its page text before it is summarized', async () => {
    // The fix for (e)'s root cause, behind the 'page-excerpts' patch gate:
    // item 104 again has no `text`, but its page is served, so the edition
    // fetches it after clustering and the summarize prompt carries the
    // page's text instead of "Excerpt: (none)".
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.kind !== 'hackernews') overrides[s.feedUrl] = notFound;
    overrides['https://hacker-news.firebaseio.com/v0/topstories.json'] = () => Response.json([101, 104]);
    overrides['https://hacker-news.firebaseio.com/v0/item/104.json'] = () =>
      Response.json({
        id: 104,
        type: 'story',
        by: 'fixture',
        time: 1795341600,
        title: 'Lab ships a smaller AI model',
        url: 'https://example.com/smaller-model',
      });
    const articleHtml = readFileSync(new URL('./fixtures/pages/article.html', import.meta.url), 'utf8');
    overrides['https://example.com/smaller-model'] = () =>
      new Response(articleHtml, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const prompts: string[] = [];
    const good = mockModel(GOOD_SUMMARY);
    const checkOk = mockModel(CHECK_OK);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) return checkOk.doStream(options);
        if (prompt.includes('relevance filter')) return mockModel('yes').doStream(options);
        prompts.push(prompt);
        return good.doStream(options);
      },
    });
    const deps = testDeps({ fetch: fixtureFetch(overrides), model });

    const result = await runEdition(deps, 'edition-workflow-test-h');

    expect(result.stage).toBe('published');
    expect(result.storiesDone).toBe(2);
    const article = deps.db
      .select()
      .from(schema.articles)
      .all()
      .find((a) => a.canonicalUrl === 'https://example.com/smaller-model');
    expect(article?.excerpt).toContain('compact language model');
    expect(article?.excerpt.length).toBeLessThanOrEqual(2000);
    const prompt = prompts.find((p) => p.includes('Lab ships a smaller AI model'));
    expect(prompt).toContain('compact language model');
    expect(prompt).not.toContain('Excerpt: (none)');
    // Item 101's 25-char fixture excerpt is thin too; its URL is not served (404).
    expect(result.pageExcerpts).toEqual({ enriched: 1, 'http-error': 1 });
  });

  test('(i) page excerpts: a page that keeps answering 503 is tallied failed and the edition still publishes', async () => {
    // The activity throws on 503 (retryable), its two attempts are spent,
    // and the workflow records 'failed' for that article — never failing
    // the edition (PR #31 review, S5). Item 101's fixture URL is not served
    // (http-error); item 104's page is served (enriched).
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.kind !== 'hackernews') overrides[s.feedUrl] = notFound;
    overrides['https://hacker-news.firebaseio.com/v0/topstories.json'] = () => Response.json([101, 104, 105]);
    overrides['https://hacker-news.firebaseio.com/v0/item/104.json'] = () =>
      Response.json({
        id: 104,
        type: 'story',
        by: 'fixture',
        time: 1795341600,
        title: 'Lab ships a smaller AI model',
        url: 'https://example.com/smaller-model',
      });
    overrides['https://hacker-news.firebaseio.com/v0/item/105.json'] = () =>
      Response.json({
        id: 105,
        type: 'story',
        by: 'fixture',
        time: 1795341600,
        title: 'Robots learn to fold laundry with AI',
        url: 'https://flaky.example.com/robots',
      });
    const articleHtml = readFileSync(new URL('./fixtures/pages/article.html', import.meta.url), 'utf8');
    overrides['https://example.com/smaller-model'] = () =>
      new Response(articleHtml, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    let flakyAttempts = 0;
    overrides['https://flaky.example.com/robots'] = () => {
      flakyAttempts++;
      return new Response('unavailable', { status: 503 });
    };
    const deps = testDeps({ fetch: fixtureFetch(overrides) });

    const result = await runEdition(deps, 'edition-workflow-test-i');

    expect(result.stage).toBe('published');
    expect(flakyAttempts).toBe(2); // the activity's two attempts
    expect(result.pageExcerpts).toEqual({ enriched: 1, 'http-error': 1, failed: 1 });
    expect(result.storyCount).toBeGreaterThan(0);
  });

  test('(j) circuit breaker & rollback: when all stories fail, rolls back story_articles without publishing empty so retry recovers', async () => {
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = notFound;
    let shouldFailAll = true;
    const good = mockModel(GOOD_SUMMARY);
    const checkOk = mockModel(CHECK_OK);
    const checkFail = mockModel(CHECK_FAIL);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) {
          return shouldFailAll ? checkFail.doStream(options) : checkOk.doStream(options);
        }
        return good.doStream(options);
      },
    });
    const recorder = recordingExportUploader();
    const deps = testDeps({ fetch: fixtureFetch(overrides), model, exportUploader: recorder });

    await expect(runEdition(deps, 'edition-workflow-test-j-1')).rejects.toMatchObject({
      cause: expect.objectContaining({ type: 'InsufficientStories' }),
    });

    // Nothing published or exported, and all story_articles locks were freed while spend history survived.
    expect(deps.db.select().from(schema.editions).all()).toEqual([]);
    expect(deps.db.select().from(schema.stories).all()).toEqual([]);
    expect(deps.db.select().from(schema.storyArticles).all()).toEqual([]);
    expect(recorder.puts).toEqual([]);
    const preservedCalls = deps.db.select().from(schema.llmCalls).all();
    expect(preservedCalls.length).toBeGreaterThan(0);
    expect(preservedCalls.every((c) => c.storyId === null && c.workflowId?.startsWith('edition-2026-11-22-'))).toBe(
      true,
    );

    // Retry on the same date now re-clusters the freed articles and publishes cleanly.
    shouldFailAll = false;
    const recovered = await runEdition(deps, 'edition-workflow-test-j-2');
    expect(recovered.stage).toBe('published');
    expect(recovered.storyCount).toBe(3);
  });

  test('(m) circuit breaker with the local model stopped: the failure names the cause, not just "0 of N passed" (2026-12-20 sandbox: only "No output generated" anywhere)', async () => {
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = notFound;
    const refused = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async () => {
        throw new Error('Cannot connect to API: connect ECONNREFUSED 127.0.0.1:11434');
      },
    });
    const deps = testDeps({ fetch: fixtureFetch(overrides), model: refused });

    const failure = await runEdition(deps, 'edition-workflow-test-m').catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(WorkflowFailedError);
    const cause = (failure as WorkflowFailedError).cause;
    expect(cause).toMatchObject({ type: 'InsufficientStories', nonRetryable: false });
    expect(cause?.message).toMatch(
      /only 0 of \d+ stories passed \(minimum \d+\); the first failure: Cannot connect to API: connect ECONNREFUSED 127\.0\.0\.1:11434; rolled back for retry$/,
    );
    expect(deps.db.select().from(schema.editions).all()).toEqual([]);
  });

  test('(l) circuit breaker: nothing clustered while every feed answers 304 fails visibly and never publishes or exports (2026-12-15/17/18: "_No stories today_" on the live index)', async () => {
    // A quiet window: every source is reachable (no missing source) but has
    // nothing new, and nothing unused is left to cluster. The breaker's old
    // minimum was 0 here, so the run rendered, published and exported an
    // empty edition.
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) {
      if (s.kind !== 'hackernews') overrides[s.feedUrl] = () => new Response(null, { status: 304 });
    }
    overrides['https://hacker-news.firebaseio.com/v0/topstories.json'] = () => Response.json([]);
    const recorder = recordingExportUploader();
    const deps = testDeps({ fetch: fixtureFetch(overrides), exportUploader: recorder });

    const failure = await runEdition(deps, 'edition-workflow-test-l').catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(WorkflowFailedError);
    const cause = (failure as WorkflowFailedError).cause;
    expect(cause).toBeInstanceOf(ApplicationFailure);
    expect(cause).toMatchObject({ type: 'InsufficientStories', nonRetryable: false });
    expect(cause?.message).toMatch(/no stories were clustered/);
    expect(deps.db.select().from(schema.editions).all()).toEqual([]);
    expect(recorder.puts).toEqual([]);
    expect(existsSync(join(deps.dataDir, 'editions', '2026-11-22.md'))).toBe(false);
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(false);
  });

  test('(m) circuit breaker: the workflow retry recovers a rolled-back day on the same workflow ID with fresh story IDs', async () => {
    // The schedule's action retries a failed run (2 minutes, 2 attempts). The
    // first attempt fails every check and rolls back; the second must find the
    // freed articles, cluster them into new stories (new `story-<id>` child
    // IDs) and publish. The backoff here is 1 second: after the earlier tests
    // in this file the time-skipping server did not skip a 2-minute backoff
    // within the test timeout, and the interval is not what this gates.
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = notFound;
    let failChecks = true;
    const good = mockModel(GOOD_SUMMARY);
    const checkOk = mockModel(CHECK_OK);
    const checkFail = mockModel(CHECK_FAIL);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) return (failChecks ? checkFail : checkOk).doStream(options);
        return good.doStream(options);
      },
    });
    const deps = testDeps({ fetch: fixtureFetch(overrides), model });
    const rolledBack: number[][] = [];

    const result = await withEditionWorkers(
      deps,
      () =>
        env.client.workflow.execute(dailyEditionWorkflow, {
          taskQueue: 'newsroom',
          workflowId: 'edition-workflow-test-m',
          args: [{ editionDate: '2026-11-22' }],
          retry: { initialInterval: '1 second', backoffCoefficient: 2, maximumAttempts: 2 },
        }),
      (acts) => ({
        ...acts,
        rollbackEdition: async (input: { editionDate: string }) => {
          rolledBack.push(
            deps.db
              .select()
              .from(schema.stories)
              .all()
              .map((s) => s.id),
          );
          const outcome = await acts.rollbackEdition(input);
          failChecks = false;
          return outcome;
        },
      }),
    );

    expect(rolledBack).toHaveLength(1);
    expect(result.stage).toBe('published');
    expect(result.storyCount).toBe(3);
    const firstIds = rolledBack[0] ?? [];
    const stories = deps.db.select().from(schema.stories).all();
    expect(stories).toHaveLength(3);
    expect(stories.every((s) => s.id > Math.max(...firstIds))).toBe(true);
  });

  test('(n) circuit breaker: a refused rollback (the date was already rejected) says so and is not retried', async () => {
    // A human rejected this date earlier; a later run for it trips the
    // breaker. rollbackEdition keeps a rejected (or published) edition as it
    // is, so the run must not claim it rolled back, and retrying cannot help.
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = notFound;
    const good = mockModel(GOOD_SUMMARY);
    const checkFail = mockModel(CHECK_FAIL);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) =>
        JSON.stringify(options.prompt).includes('fact-checker') ? checkFail.doStream(options) : good.doStream(options),
    });
    const deps = testDeps({ fetch: fixtureFetch(overrides), model });
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-22', status: 'rejected', missingSources: [], rejectionReason: 'off-topic lineup' })
      .run();

    const failure = await runEdition(deps, 'edition-workflow-test-n').catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(WorkflowFailedError);
    const cause = (failure as WorkflowFailedError).cause;
    expect(cause).toMatchObject({ type: 'InsufficientStories', nonRetryable: true });
    expect(cause?.message).toMatch(/not rolled back/);
    const [edition] = deps.db.select().from(schema.editions).all();
    expect(edition).toMatchObject({ status: 'rejected', rejectionReason: 'off-topic lineup' });
  });

  test('(o) cancellation during summarizing: a rollback that keeps failing still ends the run Cancelled, not Failed (which the schedule would retry)', async () => {
    let summarizeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      summarizeStarted = resolve;
    });
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let rollbackAttempts = 0;
    const deps = testDeps();

    const outcome = await withEditionWorkers(
      deps,
      async () => {
        const handle = await env.client.workflow.start(dailyEditionWorkflow, {
          taskQueue: 'newsroom',
          workflowId: 'edition-workflow-test-o',
          args: [{ editionDate: '2026-11-22' }],
        });
        await started;
        await handle.cancel();
        try {
          return await handle.result().catch((err: unknown) => err);
        } finally {
          release();
        }
      },
      (acts) => ({
        ...acts,
        summarizeStory: async (input: Parameters<typeof acts.summarizeStory>[0]) => {
          summarizeStarted();
          await released;
          return acts.summarizeStory(input);
        },
        rollbackEdition: async () => {
          rollbackAttempts++;
          throw new Error('database is locked');
        },
      }),
    );

    expect(rollbackAttempts).toBe(3);
    expect(outcome).toBeInstanceOf(WorkflowFailedError);
    expect((outcome as WorkflowFailedError).cause).toBeInstanceOf(CancelledFailure);
    expect((outcome as WorkflowFailedError).cause).not.toBeInstanceOf(ActivityFailure);
  });

  test('(p) cancellation during summarizing rolls the date back, and a summarize that finishes afterwards leaves no orphan rows but keeps its spend', async () => {
    // A frozen model call (the Mac slept mid-summarize) resumes after the
    // cancel has already rolled the date back: its story row is gone. The
    // foreign keys must keep it from writing a summary for a deleted story,
    // and its llm_calls row (real hosted spend) must not be lost.
    let summarizeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      summarizeStarted = resolve;
    });
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let zombieDone!: () => void;
    const zombieFinished = new Promise<void>((resolve) => {
      zombieDone = resolve;
    });
    let blocked = false;
    const deps = testDeps();

    const outcome = await withEditionWorkers(
      deps,
      async () => {
        const handle = await env.client.workflow.start(dailyEditionWorkflow, {
          taskQueue: 'newsroom',
          workflowId: 'edition-workflow-test-p',
          args: [{ editionDate: '2026-11-22' }],
        });
        await started;
        await handle.cancel();
        const result = await handle.result().catch((err: unknown) => err);
        // The rollback has committed; now the frozen call wakes up and finishes.
        expect(deps.db.select().from(schema.stories).all()).toEqual([]);
        expect(deps.db.select().from(schema.storyArticles).all()).toEqual([]);
        release();
        await zombieFinished;
        return result;
      },
      (acts) => ({
        ...acts,
        summarizeStory: async (input: Parameters<typeof acts.summarizeStory>[0]) => {
          if (blocked) return acts.summarizeStory(input);
          blocked = true;
          summarizeStarted();
          await released;
          try {
            return await acts.summarizeStory(input);
          } finally {
            zombieDone();
          }
        },
      }),
    );

    expect((outcome as WorkflowFailedError).cause).toBeInstanceOf(CancelledFailure);
    expect(deps.db.select().from(schema.editions).all()).toEqual([]);
    expect(deps.db.select().from(schema.summaries).all()).toEqual([]);
    const calls = deps.db.select().from(schema.llmCalls).all();
    const summarizeCalls = calls.filter((c) => c.purpose === 'summarize');
    expect(summarizeCalls).toHaveLength(1);
    expect(summarizeCalls[0]?.storyId).toBeNull();
  });

  test('(k) sustainable wake gate & reserve-pool sufficiency: waits out clamshell DarkWake and skips 0-body twitter links', async () => {
    let wakeChecks = 0;
    const overrides: Record<string, () => Response> = {};
    for (const s of SOURCES) if (s.kind !== 'hackernews') overrides[s.feedUrl] = notFound;
    overrides['https://hacker-news.firebaseio.com/v0/topstories.json'] = () => Response.json([101, 106]);
    overrides['https://hacker-news.firebaseio.com/v0/item/106.json'] = () =>
      Response.json({
        id: 106,
        type: 'story',
        by: 'fixture',
        time: 1795341600,
        title: 'New Flash model gains 12 points on benchmark',
        url: 'https://twitter.com/example/status/123456',
      });
    const deps = testDeps({
      fetch: fixtureFetch(overrides),
      checkWake: async () => {
        wakeChecks++;
        return wakeChecks < 3
          ? { sustainable: false, reason: 'clamshell-sleep' }
          : { sustainable: true, reason: 'awake' };
      },
    });

    const result = await withEditionWorkers(deps, () =>
      env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-workflow-test-k',
        args: [{ editionDate: '2026-11-22', wakePollInterval: '1 second' }],
      }),
    );
    expect(wakeChecks).toBe(3);
    expect(result.stage).toBe('published');
    // The wait is kept in the result (and was the progress query's stage while it lasted).
    expect(result.wakeWait).toMatchObject({ checks: 2, last: 'clamshell-sleep' });
    // Only item 101 was clustered; the 0-body twitter.com link (106) was filtered out,
    // and the morning report can say why (2026-12-16 story-341).
    expect(result.storiesTotal).toBe(1);
    expect(result.storyCount).toBe(1);
    expect(result.skippedCandidates).toEqual([
      { headline: 'New Flash model gains 12 points on benchmark', sourceId: 'hackernews', reason: 'unreadable-host' },
    ]);
  });

  test('(l) wake gate (2026-12-11 shape: a DarkWake ends mid-check): a check that fails every attempt keeps the run waiting', async () => {
    // The check activity is scheduled at the end of a short DarkWake; the Mac
    // sleeps with it started and its start-to-close expires on the next wake,
    // attempt after attempt. That is the host sleeping, not a reason to fail
    // the run (before the fix the ActivityFailure escaped and failed it).
    let wakeChecks = 0;
    const deps = testDeps({
      checkWake: async () => {
        wakeChecks++;
        if (wakeChecks <= 3) throw new Error('synthetic: the host slept before the check reported back');
        return { sustainable: true, reason: 'awake' };
      },
    });
    const result = await withEditionWorkers(deps, () =>
      env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'edition-workflow-test-l',
        args: [{ editionDate: '2026-11-22', wakePollInterval: '1 second' }],
      }),
    );
    // Three failed attempts (one activity), then the next poll's check passes.
    expect(wakeChecks).toBe(4);
    expect(result.stage).toBe('published');
    expect(result.storyCount).toBeGreaterThan(0);
  });

  test('(m) wake gate (2026-12-15 shape: lid closed all day): gives up at the wall-clock deadline, not after a poll count', async () => {
    // While the lid is closed a timer only fires at the next DarkWake (~15
    // minutes apart), so the time a poll takes is not its interval: 144 polls
    // of "5 minutes" stretched to ~36 h, past the next weekday's 06:30 slot
    // (which overlap SKIP then skips while this run waits). The bound must be
    // wall-clock. Shown here with a 1-hour poll: a poll count waits 144 h; the
    // deadline is 12 h after the run's start (this test server sets no
    // scheduled start time), the schedules' catch-up window.
    // Server-clock time of each check (the activity's scheduled time).
    const checkedAt: number[] = [];
    const deps = testDeps({
      checkWake: async () => {
        checkedAt.push(Context.current().info.currentAttemptScheduledTimestampMs);
        return { sustainable: false, reason: 'clamshell-sleep' };
      },
    });
    // A fresh server: a run an earlier test left behind can hold this file's
    // server's time skipping, and this test needs 12 hours skipped.
    const isolated = await TestWorkflowEnvironment.createTimeSkipping();
    const failure = await withEditionWorkers(
      deps,
      () =>
        isolated.client.workflow.execute(dailyEditionWorkflow, {
          taskQueue: 'newsroom',
          workflowId: 'edition-workflow-test-m',
          args: [{ editionDate: '2026-11-22', wakePollInterval: '1 hour' }],
        }),
      undefined,
      isolated,
    )
      .then(
        () => undefined,
        (err: unknown) => err,
      )
      .finally(() => isolated.teardown());
    expect(failure).toMatchObject({ cause: expect.objectContaining({ type: 'HostAsleep' }) });
    const waitedHours = ((checkedAt.at(-1) ?? 0) - (checkedAt[0] ?? 0)) / 3_600_000;
    expect(waitedHours).toBeGreaterThanOrEqual(11.9);
    expect(waitedHours).toBeLessThanOrEqual(12.1);
    expect(checkedAt).toHaveLength(13); // at 0 h, 1 h, ... 12 h
    expect((failure as WorkflowFailedError).cause?.message).toContain('13 checks, last: clamshell-sleep');
    // Waited without touching the database: nothing clustered, nothing published.
    expect(deps.db.select().from(schema.stories).all()).toEqual([]);
    expect(deps.db.select().from(schema.editions).all()).toEqual([]);
  });
});

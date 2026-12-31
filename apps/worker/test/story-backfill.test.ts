// story:backfill (2026-12-29 story-520): a story the fact check dropped from
// an edition that then published could not be added back. The backfill runs
// the real storyWorkflow again; a summary that passes reaches the published
// edition's files, its count and the web export, and one that fails again
// changes nothing. Fixtures are the synthetic feed fixtures and mock models.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROMPT_VERSION, SOURCES } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { MockLanguageModelV4 } from 'ai/test';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { backfillStory, backfillStoryReport } from '../src/backfill-story.ts';
import { dailyEditionWorkflow, storyWorkflow } from '../src/workflows/index.ts';
import {
  aiSdkTestPlugin,
  CHECK_FAIL,
  CHECK_OK,
  fixtureFetch,
  GOOD_SUMMARY,
  mockModel,
  type RecordingExportUploader,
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
const DATE = '2026-11-22';

async function withWorkers<T>(deps: ActivityDeps, body: () => Promise<T>): Promise<T> {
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
    return await body();
  } finally {
    newsroom.shutdown();
    llmWorker.shutdown();
    await runs;
  }
}

/**
 * An edition from The Verge fixture (3 stories) whose "killer robots" story
 * fails the fact check while `state.checkerRejects` is true; flip it to let
 * that story pass on the backfill.
 */
async function publishedEditionWithOneDrop(name: string) {
  const overrides: Record<string, () => Response> = {};
  for (const s of SOURCES) if (s.id !== 'verge-ai') overrides[s.feedUrl] = () => new Response('', { status: 404 });
  const good = mockModel(GOOD_SUMMARY);
  const checkOk = mockModel(CHECK_OK);
  const checkFail = mockModel(CHECK_FAIL);
  const state = { checkerRejects: true };
  const model = new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async (options) => {
      const prompt = JSON.stringify(options.prompt);
      if (prompt.includes('fact-checker')) {
        return state.checkerRejects && prompt.includes('killer robots')
          ? checkFail.doStream(options)
          : checkOk.doStream(options);
      }
      return good.doStream(options);
    },
  });
  const deps = testDeps({ fetch: fixtureFetch(overrides), model });
  const result = await withWorkers(deps, () =>
    env.client.workflow.execute(dailyEditionWorkflow, {
      taskQueue: 'newsroom',
      workflowId: `story-backfill-${name}`,
      args: [{ editionDate: DATE }],
    }),
  );
  expect(result.stage).toBe('published');
  expect(result.storyCount).toBe(2);
  const dropped = result.droppedStories[0]?.storyId;
  if (dropped === undefined) throw new Error('the fixture edition dropped no story');
  const uploader = deps.exportUploader as RecordingExportUploader;
  uploader.puts.length = 0;
  const acts = createActivities(deps);
  const backfillDeps = {
    db: deps.db,
    runStory: async (storyId: number) => {
      await env.client.workflow.execute(storyWorkflow, {
        taskQueue: 'newsroom',
        workflowId: `story-${storyId}-${name}`,
        args: [{ storyId, promptVersion: PROMPT_VERSION }],
      });
    },
    refreshPublishedEdition: acts.refreshPublishedEdition,
    renderEdition: acts.renderEdition,
    exportEdition: acts.exportEdition,
  };
  return { deps, state, dropped, uploader, backfillDeps };
}

const editionRow = (deps: ActivityDeps) =>
  deps.db.select().from(schema.editions).where(eq(schema.editions.date, DATE)).get();

describe('story:backfill (2026-12-29 story-520: a dropped story could not be added back)', () => {
  test('a summary that now passes reaches the published edition, its count and the web export', async () => {
    const { deps, state, dropped, uploader, backfillDeps } = await publishedEditionWithOneDrop('passes');
    const publishedAt = editionRow(deps)?.publishedAt;
    state.checkerRejects = false;

    const outcome = await withWorkers(deps, () => backfillStory(backfillDeps, dropped));

    expect(outcome).toMatchObject({ kind: 'republished', editionDate: DATE, storyCount: 3 });
    expect(editionRow(deps)).toMatchObject({ status: 'published', storyCount: 3, publishedAt });
    const published = readFileSync(join(deps.dataDir, 'published', `${DATE}.md`), 'utf8');
    expect(published).toBe(readFileSync(join(deps.dataDir, 'editions', `${DATE}.md`), 'utf8'));
    const json = JSON.parse(readFileSync(join(deps.dataDir, 'editions', `${DATE}.json`), 'utf8'));
    expect(json.stories.map((s: { storyId: number }) => s.storyId)).toContain(dropped);
    const exported = uploader.puts.find((p) => p.key === `editions/${DATE}.json`);
    expect(JSON.parse(exported?.body ?? '{}').stories).toHaveLength(3);
    expect(backfillStoryReport(dropped, outcome)).toMatchObject({ ok: true });
  });

  test('a summary that fails again changes nothing and says why', async () => {
    const { deps, dropped, uploader, backfillDeps } = await publishedEditionWithOneDrop('fails');
    const before = readFileSync(join(deps.dataDir, 'published', `${DATE}.md`), 'utf8');

    const outcome = await withWorkers(deps, () => backfillStory(backfillDeps, dropped));

    expect(outcome).toMatchObject({ kind: 'dropped', editionDate: DATE });
    expect(outcome.kind === 'dropped' && outcome.cause).toMatch(/^summary failed the fact check 3 times: /);
    expect(editionRow(deps)?.storyCount).toBe(2);
    expect(readFileSync(join(deps.dataDir, 'published', `${DATE}.md`), 'utf8')).toBe(before);
    expect(uploader.puts).toEqual([]);
    expect(backfillStoryReport(dropped, outcome)).toMatchObject({ ok: false });
  });

  test('refuses, running nothing, for a missing story or a rejected edition; a story already in its edition is refreshed, not re-run', async () => {
    const { deps, dropped, backfillDeps } = await publishedEditionWithOneDrop('refuses');
    let runs = 0;
    const counting = { ...backfillDeps, runStory: async () => void runs++ };
    const kept = deps.db.select().from(schema.summaries).get()?.storyId ?? 0;

    // Already summarized: no story run, but the refresh/export still run, so
    // a backfill that died after storing its summary can be finished by
    // re-running the command.
    expect(await backfillStory(counting, kept)).toMatchObject({ kind: 'republished', alreadySummarized: true });
    expect(await backfillStory(counting, 99_999)).toMatchObject({ kind: 'refused' });
    deps.db.update(schema.editions).set({ status: 'rejected' }).where(eq(schema.editions.date, DATE)).run();
    expect(await backfillStory(counting, dropped)).toMatchObject({ kind: 'refused' });
    expect(runs).toBe(0);
  });

  test('refreshPublishedEdition refuses an edition that is not published', async () => {
    const deps = testDeps();
    await expect(createActivities(deps).refreshPublishedEdition({ editionDate: DATE })).rejects.toThrow(
      /not published \(status: no edition row\)/,
    );
  });
});

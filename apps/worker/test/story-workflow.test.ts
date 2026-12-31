import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCES } from '@newsroom/core';
import { getEditionStories, schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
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
  newsroomModel,
  testDeps,
} from './helpers.ts';

// Step 8: per-story work runs in `storyWorkflow` children — summarize, then a
// self-check that the summary mentions only facts in the excerpts, with up to
// two re-summarize attempts (with cumulative feedback) before the story is
// skipped. These tests pin the outcomes through the edition workflow: check
// passes (initial draft, first rewrite, or second rewrite) → story included;
// check fails three times → story skipped, edition still publishes; child
// failure → story skipped (the summarize-failure case is also pinned by
// edition-workflow test (b), which now runs through children).

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));

async function runEdition(
  deps: ActivityDeps,
  workflowId: string,
  overrides: Partial<ReturnType<typeof createActivities>> = {},
): Promise<DailyEditionResult> {
  const {
    summarizeStory,
    checkSummary,
    discardSummary,
    checkHackerNewsArticle,
    checkVocabulary,
    ...newsroomActivities
  } = { ...createActivities(deps), ...overrides };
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

  test('check fails three times for one story: that story is skipped, the edition still publishes', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const checkPass = mockModel(CHECK_OK);
    const checkFail = mockModel(CHECK_FAIL);
    const killerWriterPrompts: string[] = [];
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) {
          // The killer-robots story's excerpts fail every check attempt.
          return prompt.includes('killer robots') ? checkFail.doStream(options) : checkPass.doStream(options);
        }
        if (prompt.includes('killer robots')) killerWriterPrompts.push(prompt);
        return summary.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-fail-three-times');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(2);
    expect(result.storyCount).toBe(2);
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);

    // Repeating the exact same problem on checks #1 and #2 must not emit a duplicate "earlier draft" section.
    expect(killerWriterPrompts).toHaveLength(3);
    expect(killerWriterPrompts[2]).not.toContain('Rejected in an earlier draft too');

    // The skipped story is the one with no summary left in the DB.
    const stories = deps.db.select().from(schema.stories).all();
    const summaries = deps.db.select().from(schema.summaries).all();
    expect(summaries).toHaveLength(2);
    const skipped = stories.filter((s) => !summaries.some((sum) => sum.storyId === s.id));
    expect(skipped).toHaveLength(1);
    const skippedId = skipped[0]?.id;

    // Its trail: summarized, checked (fail), re-summarized, checked (fail),
    // re-summarized with cumulative feedback, checked (fail), discarded.
    const calls = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.storyId === skippedId);
    expect(calls.filter((c) => c.purpose === 'summarize' && c.ok)).toHaveLength(3);
    expect(calls.filter((c) => c.purpose === 'check' && c.ok)).toHaveLength(3);
    // The two passing stories were checked once each: 5 check rows in total.
    const allChecks = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.purpose === 'check');
    expect(allChecks).toHaveLength(5);
  });

  test('check #1 fails and rewrite #1 passes check #2: stops at 2 drafts and 2 checks', async () => {
    const good = mockModel(GOOD_SUMMARY);
    const checkPass = mockModel(CHECK_OK);
    const checkFail = mockModel(CHECK_FAIL);
    const vocabPass = newsroomModel();
    let killerDrafts = 0;
    let killerChecks = 0;
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('vocabulary card checker')) return vocabPass.doStream(options);
        if (!prompt.includes('killer robots')) {
          return prompt.includes('fact-checker') ? checkPass.doStream(options) : good.doStream(options);
        }
        if (prompt.includes('fact-checker')) {
          killerChecks++;
          return killerChecks === 1 ? checkFail.doStream(options) : checkPass.doStream(options);
        }
        killerDrafts++;
        return good.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-first-rewrite-pass');

    expect(result.stage).toBe('published');
    expect(result.storiesDone).toBe(3);
    expect(result.storyCount).toBe(3);
    expect(result.droppedStories).toEqual([]);
    expect(killerDrafts).toBe(2);
    expect(killerChecks).toBe(2);
  });

  // 2026-12-30 story-544 & 2026-12-29 story-520: rewrite #1 fixed check #1's fault
  // but introduced a brand-new localized slip on check #2. A second rewrite with
  // cumulative feedback fixes check #2's slip without regressing to check #1's fault.
  test('second rewrite with cumulative feedback rescues a story whose first rewrite introduced a new slip (2026-12-30 story-544)', async () => {
    const good = mockModel(GOOD_SUMMARY);
    const draft1 = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'The roundup leads with Meridian building new chips to challenge Contoso.',
      }),
    );
    const draft2 = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'The roundup notes Meridian building new chips for Contoso.',
      }),
    );
    const draft3 = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'The roundup notes Meridian building new chips to take on Contoso.',
      }),
    );
    const checkPass = mockModel(CHECK_OK);
    const checkFail1 = mockModel(
      JSON.stringify({
        problems: [
          {
            claim: 'leads with Meridian building new chips to challenge Contoso',
            sourceSays: 'not stated in the sources',
            mismatch: 'the roundup leads with another story',
            kind: 'contradicts',
            isError: true,
          },
        ],
      }),
    );
    const checkFail2 = mockModel(
      JSON.stringify({
        problems: [
          {
            claim: 'Meridian building new chips for Contoso',
            sourceSays: 'not stated in the sources',
            mismatch: 'built to take on Contoso, not for Contoso',
            kind: 'contradicts',
            isError: true,
          },
        ],
      }),
    );

    const vocabPass = newsroomModel();
    let killerDrafts = 0;
    let killerChecks = 0;
    const killerWriterPrompts: string[] = [];
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('vocabulary card checker')) return vocabPass.doStream(options);
        if (!prompt.includes('killer robots')) {
          return prompt.includes('fact-checker') ? checkPass.doStream(options) : good.doStream(options);
        }
        if (prompt.includes('fact-checker')) {
          killerChecks++;
          if (killerChecks === 1) return checkFail1.doStream(options);
          if (killerChecks === 2) return checkFail2.doStream(options);
          return checkPass.doStream(options);
        }
        killerDrafts++;
        killerWriterPrompts.push(prompt);
        if (killerDrafts === 1) return draft1.doStream(options);
        if (killerDrafts === 2) return draft2.doStream(options);
        return draft3.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-second-rewrite');

    expect(result.stage).toBe('published');
    expect(result.storiesTotal).toBe(3);
    expect(result.storiesDone).toBe(3);
    expect(result.storyCount).toBe(3);
    expect(result.droppedStories).toEqual([]);
    expect(killerDrafts).toBe(3);
    expect(killerChecks).toBe(3);
    // Rewrite #1 receives Previous draft (draft1) + check #1's problem, without an earlier-draft section.
    expect(killerWriterPrompts[1]).toContain('Previous draft:');
    expect(killerWriterPrompts[1]).toContain(
      'The roundup leads with Meridian building new chips to challenge Contoso.',
    );
    expect(killerWriterPrompts[1]).toContain('the roundup leads with another story');
    expect(killerWriterPrompts[1]).not.toContain('Rejected in an earlier draft too');
    // Rewrite #2 receives Previous draft (draft2, not draft1), check #2's new problem, AND check #1's earlier finding.
    expect(killerWriterPrompts[2]).toContain('Previous draft:');
    expect(killerWriterPrompts[2]).toContain(
      'Summary (EN): The roundup notes Meridian building new chips for Contoso.',
    );
    expect(killerWriterPrompts[2]).not.toContain(
      'Summary (EN): The roundup leads with Meridian building new chips to challenge Contoso.',
    );
    expect(killerWriterPrompts[2]).toContain('Meridian building new chips for Contoso');
    expect(killerWriterPrompts[2]).toContain('Rejected in an earlier draft too; do not bring any of these back:');
    expect(killerWriterPrompts[2]).toContain('leads with Meridian building new chips to challenge Contoso');
    // Persisted DB summary matches draft3.
    expect(
      deps.db
        .select()
        .from(schema.summaries)
        .all()
        .map((s) => s.summaryEn),
    ).toContain('The roundup notes Meridian building new chips to take on Contoso.');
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

  test('a failed vocabulary card is dropped and reported; the story still publishes', async () => {
    const base = newsroomModel();
    const bad = mockModel(
      JSON.stringify({
        cards: [
          { n: 1, isName: false, reason: 'wrong meaning', ok: false },
          { n: 2, isName: false, reason: 'correct', ok: true },
          { n: 3, isName: false, reason: 'correct', ok: true },
        ],
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('vocabulary card checker') && prompt.includes('killer robots'))
          return bad.doStream(options);
        return base.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-vocabulary-drop');

    expect(result.storyCount).toBe(3);
    expect(result.droppedStories).toEqual([]);
    expect(result.droppedVocabulary).toMatchObject([{ term: 'revenue', status: 'failed', reason: 'wrong meaning' }]);
  });

  test('a vocabulary check that cannot run never fails the story', async () => {
    const base = newsroomModel();
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        if (JSON.stringify(options.prompt).includes('vocabulary card checker')) throw new Error('checker is down');
        return base.doStream(options);
      },
    });
    const deps = testDeps({ fetch: vergeOnlyFetch(), model });

    const result = await runEdition(deps, 'story-workflow-test-vocabulary-down');

    expect(result.storyCount).toBe(3);
    expect(result.droppedStories).toEqual([]);
    expect(result.droppedVocabulary).toHaveLength(3);
    expect(result.droppedVocabulary?.every((d) => d.status === 'unchecked' && d.term === undefined)).toBe(true);
    // The cards stay recorded, and none is published.
    const rows = deps.db.select().from(schema.vocabularyVerdicts).all();
    expect(rows).toHaveLength(9);
    expect(rows.every((r) => r.status === 'unchecked')).toBe(true);
  });

  test('a vocabulary check that fails before recording anything publishes no card', async () => {
    const deps = testDeps({ fetch: vergeOnlyFetch() });

    const result = await runEdition(deps, 'story-workflow-test-vocabulary-unseeded', {
      checkVocabulary: async () => {
        throw ApplicationFailure.nonRetryable('failed before any verdict row', 'SeedingFailed');
      },
    });

    expect(result.storyCount).toBe(3);
    expect(result.droppedVocabulary).toHaveLength(3);
    expect(deps.db.select().from(schema.vocabularyVerdicts).all()).toEqual([]);
    expect(getEditionStories(deps.db, '2026-11-22').flatMap((s) => s.vocabulary)).toEqual([]);
  });
});

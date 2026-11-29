import { PROMPT_VERSION } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { GOOD_SUMMARY, mockModel, NOW, testDeps } from './helpers.ts';

function seedStory(deps: ReturnType<typeof testDeps>): number {
  const article = deps.db
    .insert(schema.articles)
    .values({
      sourceId: 'verge-ai',
      canonicalUrl: 'https://a.test/nvidia',
      title: 'Nvidia reports record revenue',
      excerpt: 'Nvidia said quarterly revenue reached a record on AI chip demand.',
      firstSeenAt: NOW.toISOString(),
    })
    .returning({ id: schema.articles.id })
    .get();
  const story = deps.db
    .insert(schema.stories)
    .values({ editionDate: '2026-11-22', headline: 'Nvidia reports record revenue' })
    .returning({ id: schema.stories.id })
    .get();
  deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
  return story.id;
}

describe('summarizeStory', () => {
  test('streams a schema-valid summary, heartbeats, records the call, and skips on a second run', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    const env = new MockActivityEnvironment();
    const heartbeats: unknown[] = [];
    env.on('heartbeat', (d: unknown) => heartbeats.push(d));

    expect(await env.run(acts.summarizeStory, { storyId })).toEqual({ storyId, skipped: false });
    expect(heartbeats.length).toBeGreaterThan(1);

    const [summary] = deps.db.select().from(schema.summaries).all();
    expect(summary).toMatchObject({ storyId, promptVersion: PROMPT_VERSION, headlineZh: '英伟达营收创纪录' });
    expect(summary?.vocabulary).toHaveLength(3);
    expect(summary?.vocabulary[0]).toEqual({
      term: 'revenue',
      definitionEn: 'Money a company earns from its business',
      glossZh: '营收',
    });
    const [call] = deps.db.select().from(schema.llmCalls).all();
    expect(call).toMatchObject({ storyId, ok: true, inputTokens: 120, outputTokens: 60 });

    // Idempotent: a retry after a crash does not call the model again.
    const model = deps.model as ReturnType<typeof mockModel>;
    expect(await env.run(acts.summarizeStory, { storyId })).toEqual({ storyId, skipped: true });
    expect(model.doStreamCalls).toHaveLength(1);
  });

  test('output that does not match the schema throws (so Temporal retries) and is logged as a failed call', async () => {
    const deps = testDeps({ model: mockModel('{"headlineEn": "only this"}') });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    await expect(new MockActivityEnvironment().run(acts.summarizeStory, { storyId })).rejects.toThrow();
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(0);
    expect(deps.db.select().from(schema.llmCalls).all()).toMatchObject([{ ok: false }]);
  });

  test('persists optional v3 editorial metadata fields and defaults omitted ones cleanly', async () => {
    const richSummary = JSON.stringify({
      ...JSON.parse(GOOD_SUMMARY),
      category: 'chips',
      significance: 'lead',
      whyItMattersEn: 'Record GPU demand reinforces hyperscaler capex momentum.',
      whyItMattersZh: '创纪录的 GPU 需求印证了超大规模云厂商资本支出的持续增长。',
    });
    const deps = testDeps({ model: mockModel(richSummary) });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    await new MockActivityEnvironment().run(acts.summarizeStory, { storyId });
    const [stored] = deps.db.select().from(schema.summaries).all();
    expect(stored).toMatchObject({
      storyId,
      promptVersion: PROMPT_VERSION,
      category: 'chips',
      significance: 'lead',
      whyItMattersEn: 'Record GPU demand reinforces hyperscaler capex momentum.',
      whyItMattersZh: '创纪录的 GPU 需求印证了超大规模云厂商资本支出的持续增长。',
    });
  });
});

describe('checkSummary (Step 8 self-check + P1 vocabulary pruning)', () => {
  test('returns the checker verdict for a stored summary and records a check call', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    // testDeps' model answers fact-check prompts with { ok: true, problems: [] }.
    expect(await env.run(acts.checkSummary, { storyId })).toEqual({
      ok: true,
      problems: [],
      vocabularyProblems: [],
    });
    const checks = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.purpose === 'check');
    expect(checks).toMatchObject([{ storyId, ok: true }]);
  });

  test('a failing verdict comes back with its problems, and the summary is left in place', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const checkFail = mockModel(JSON.stringify({ ok: false, problems: ['invented: a $10B revenue figure'] }));
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) =>
        JSON.stringify(options.prompt).includes('fact-checker')
          ? checkFail.doStream(options)
          : summary.doStream(options),
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    expect(await env.run(acts.checkSummary, { storyId })).toEqual({
      ok: false,
      problems: ['invented: a $10B revenue figure'],
      vocabularyProblems: [],
    });
    // The check is read-only: discarding is the child workflow's decision.
    const [stored] = deps.db.select().from(schema.summaries).all();
    expect(stored?.vocabulary).toHaveLength(3);
    expect(stored?.vocabularyVerdicts).toEqual([]);
  });

  test('a summary that describes its source material fails without calling the model (proposal 1)', async () => {
    const metaSummary = JSON.stringify({
      ...JSON.parse(GOOD_SUMMARY),
      headlineEn: 'Title-only listing lacks body text',
      summaryEn: 'The excerpt section contains no text.',
    });
    const deps = testDeps({ model: mockModel(metaSummary) });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    const verdict = await env.run(acts.checkSummary, { storyId });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toContain('describes the source material');
    expect(verdict.vocabularyProblems).toEqual([]);
    const checks = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.purpose === 'check');
    expect(checks).toHaveLength(0);
    // Read-only, like the model check: the child decides what happens next.
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(1);
  });

  test('no stored summary fails closed without calling the model', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    expect(await new MockActivityEnvironment().run(acts.checkSummary, { storyId })).toEqual({
      ok: false,
      problems: [`no summary stored for story ${storyId}`],
      vocabularyProblems: [],
    });
    expect(deps.db.select().from(schema.llmCalls).all()).toHaveLength(0);
  });

  test('an inconsistent verdict (ok=true with problems listed) is rejected, not returned', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const checkBad = mockModel(JSON.stringify({ ok: true, problems: ['invented: a $10B revenue figure'] }));
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) =>
        JSON.stringify(options.prompt).includes('fact-checker')
          ? checkBad.doStream(options)
          : summary.doStream(options),
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    // SummaryCheck requires ok=true exactly when problems is empty; the
    // inconsistent verdict fails the activity (so it retries) instead of
    // publishing a summary the checker flagged.
    await expect(env.run(acts.checkSummary, { storyId })).rejects.toThrow();
  });

  test('ClickBench-style model vocabularyProblems prunes only the bad card, records vocabularyVerdicts, and is idempotent on re-check', async () => {
    const clickBenchSummary = JSON.stringify({
      headlineEn: 'ClickBench query latency drops in new engine',
      summaryEn: 'The analytical engine cut ClickBench query time and boosted quarterly revenue.',
      headlineZh: '新引擎降低 ClickBench 查询延迟',
      summaryZh: '该分析引擎缩短了 ClickBench 查询耗时并推动季度营收增长。',
      vocabulary: [
        {
          term: 'ClickBench',
          definitionEn: 'A benchmark evaluating click-worthy headlines',
          glossZh: '点击率标题基准',
        },
        { term: 'revenue', definitionEn: 'Money a company earns from its business', glossZh: '营收' },
        { term: 'quarterly', definitionEn: 'Happening every three months', glossZh: '每季度的' },
      ],
    });
    const checkVerdict = JSON.stringify({
      ok: true,
      problems: [],
      vocabularyProblems: [
        {
          term: 'ClickBench',
          reason: 'Definition guesses click-worthy headlines instead of analytical query benchmark',
        },
      ],
    });
    let lastCheckPrompt = '';
    const summaryModel = mockModel(clickBenchSummary);
    const checkerModel = mockModel(checkVerdict);
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('fact-checker')) {
          lastCheckPrompt = prompt;
          return checkerModel.doStream(options);
        }
        return summaryModel.doStream(options);
      },
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();

    await env.run(acts.summarizeStory, { storyId });
    const firstVerdict = await env.run(acts.checkSummary, { storyId });

    expect(lastCheckPrompt).toContain('ClickBench');
    expect(firstVerdict).toEqual({
      ok: true,
      problems: [],
      vocabularyProblems: [
        {
          term: 'ClickBench',
          reason: 'Definition guesses click-worthy headlines instead of analytical query benchmark',
        },
      ],
    });

    const [storedAfterFirst] = deps.db.select().from(schema.summaries).all();
    expect(storedAfterFirst?.vocabulary.map((v) => v.term)).toEqual(['revenue', 'quarterly']);
    expect(storedAfterFirst?.vocabularyVerdicts).toEqual([
      {
        term: 'ClickBench',
        definitionEn: 'A benchmark evaluating click-worthy headlines',
        glossZh: '点击率标题基准',
        passed: false,
        reason: 'Definition guesses click-worthy headlines instead of analytical query benchmark',
      },
      { term: 'revenue', definitionEn: 'Money a company earns from its business', glossZh: '营收', passed: true },
      { term: 'quarterly', definitionEn: 'Happening every three months', glossZh: '每季度的', passed: true },
    ]);

    // Re-running checkSummary reconstructs originalCards from vocabularyVerdicts and stays idempotent.
    const secondVerdict = await env.run(acts.checkSummary, { storyId });
    expect(secondVerdict).toEqual(firstVerdict);
    const [storedAfterSecond] = deps.db.select().from(schema.summaries).all();
    expect(storedAfterSecond?.vocabulary).toEqual(storedAfterFirst?.vocabulary);
    expect(storedAfterSecond?.vocabularyVerdicts).toEqual(storedAfterFirst?.vocabularyVerdicts);
  });

  test('deterministic placeholder and trivial SDE vocabulary problems are pruned even when the model checker returns empty vocabularyProblems', async () => {
    const noisyVocabSummary = JSON.stringify({
      ...JSON.parse(GOOD_SUMMARY),
      vocabulary: [
        { term: 'Nvidia', definitionEn: '[Brand/Product Name]', glossZh: '[品牌/产品名称]' },
        { term: 'AI', definitionEn: 'Artificial intelligence technology', glossZh: '人工智能' },
        { term: 'revenue', definitionEn: 'Money a company earns from its business', glossZh: '营收' },
      ],
    });
    const summaryModel = mockModel(noisyVocabSummary);
    const checkOk = mockModel(JSON.stringify({ ok: true, problems: [] }));
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) =>
        JSON.stringify(options.prompt).includes('fact-checker')
          ? checkOk.doStream(options)
          : summaryModel.doStream(options),
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();

    await env.run(acts.summarizeStory, { storyId });
    const verdict = await env.run(acts.checkSummary, { storyId });

    expect(verdict.ok).toBe(true);
    expect(verdict.problems).toEqual([]);
    expect(verdict.vocabularyProblems.map((v) => v.term)).toEqual(['Nvidia', 'AI']);

    const [stored] = deps.db.select().from(schema.summaries).all();
    expect(stored?.vocabulary).toEqual([
      { term: 'revenue', definitionEn: 'Money a company earns from its business', glossZh: '营收' },
    ]);
    expect(stored?.vocabularyVerdicts.map((v) => ({ term: v.term, passed: v.passed }))).toEqual([
      { term: 'Nvidia', passed: false },
      { term: 'AI', passed: false },
      { term: 'revenue', passed: true },
    ]);
  });

  test('discardSummary removes the stored summary (the child\u2019s skip path)', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(1);

    await env.run(acts.discardSummary, { storyId });
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(0);
  });
});

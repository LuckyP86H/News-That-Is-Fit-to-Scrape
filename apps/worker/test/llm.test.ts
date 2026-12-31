import { PROMPT_VERSION } from '@newsroom/core';
import { getEditionStories, schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { MockLanguageModelV4 } from 'ai/test';
import { eq } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { buildCheckPrompt, buildPrompt } from '../src/activities/llm.ts';
import { CHECK_FAIL, GOOD_SUMMARY, mockModel, NOW, testDeps } from './helpers.ts';

function seedStory(deps: ReturnType<typeof testDeps>): number {
  const article = deps.db
    .insert(schema.articles)
    .values({
      sourceId: 'verge-ai',
      canonicalUrl: 'https://a.test/nvidia',
      title: 'Nvidia reports record revenue',
      // Past the reserve pool's 150-character minimum body, so the writer gets the full brief.
      excerpt:
        'Nvidia said quarterly revenue reached a record on AI chip demand. The figures were given in its quarterly report, with a breakdown by product line and by region.',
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
  test('stores at most three vocabulary cards, however many the writer sends', async () => {
    const vocabulary = ['a', 'b', 'c', 'd', 'e'].map((term) => ({ term, definitionEn: 'A thing', glossZh: '事物' }));
    const deps = testDeps({ model: mockModel(JSON.stringify({ ...JSON.parse(GOOD_SUMMARY), vocabulary })) });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    await new MockActivityEnvironment().run(acts.summarizeStory, { storyId });

    expect(
      deps.db
        .select()
        .from(schema.summaries)
        .all()[0]
        ?.vocabulary.map((v) => v.term),
    ).toEqual(['a', 'b', 'c']);
  });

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
});

describe('checkSummary (Step 8 self-check)', () => {
  test('returns the checker verdict for a stored summary and records a check call', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    // testDeps' model answers fact-check prompts with { ok: true, problems: [] }.
    expect(await env.run(acts.checkSummary, { storyId })).toEqual({ ok: true, problems: [] });
    const checks = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.purpose === 'check');
    expect(checks).toMatchObject([{ storyId, ok: true }]);
  });

  test('a failing verdict comes back with its problems, and the summary is left in place', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const checkFail = mockModel(CHECK_FAIL);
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
      problems: ['"record quarterly revenue": the sources give no revenue figure (sources: not stated in the sources)'],
    });
    // The check is read-only: discarding is the child workflow's decision.
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(1);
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
    });
    expect(deps.db.select().from(schema.llmCalls).all()).toHaveLength(0);
  });

  test('working notes and problems that do not quote the summary are set aside, so the summary passes', async () => {
    const summary = mockModel(GOOD_SUMMARY);
    const checkBad = mockModel(
      JSON.stringify({
        problems: [
          {
            claim: 'record quarterly revenue',
            sourceSays: 'This matches the source.',
            mismatch: 'none',
            kind: 'not-stated',
            isError: false,
          },
          {
            claim: "Let's re-evaluate the date",
            sourceSays: 'Possibly in the future.',
            mismatch: 'the date may be in the future',
            kind: 'not-stated',
            isError: true,
          },
        ],
      }),
    );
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

    expect(await env.run(acts.checkSummary, { storyId })).toEqual({
      ok: true,
      problems: [],
      ignored: [
        '"record quarterly revenue": none (sources: This matches the source.)',
        '"Let\'s re-evaluate the date": the date may be in the future (sources: Possibly in the future.)',
      ],
    });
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

  test('summarizeStory repairs a number-guard fault in place before checkSummary runs (2026-12-02 drops)', async () => {
    const badNumbers = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'Nvidia reported 84 million in quarterly revenue.',
        summaryZh: '英伟达公布季度营收 8400 万美元。',
      }),
    );
    const fixed = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'Nvidia reported 840 million in quarterly revenue.',
        summaryZh: '英伟达公布季度营收 8.4 亿美元。',
      }),
    );
    let summarizeCalls = 0;
    const prompts: string[] = [];
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        summarizeCalls++;
        prompts.push(JSON.stringify(options.prompt));
        return summarizeCalls === 1 ? badNumbers.doStream(options) : fixed.doStream(options);
      },
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    deps.db.update(schema.articles).set({ excerpt: 'Nvidia said quarterly revenue reached 8.4 亿美元.' }).run();

    await new MockActivityEnvironment().run(acts.summarizeStory, { storyId });

    expect(summarizeCalls).toBe(2);
    expect(prompts[1]).toContain('is not a figure any source states');
    expect(
      deps.db
        .select()
        .from(schema.llmCalls)
        .all()
        .map((c) => c.purpose),
    ).toEqual(['summarize', 'summarize-repair']);
    expect(deps.db.select().from(schema.summaries).all()[0]?.summaryEn).toContain('840 million');
  });

  test('summarizeStory repairs a malformed headline in place before checkSummary runs (2026-12-04 story-143)', async () => {
    const brokenHeadline = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        headlineZh: ', ',
      }),
    );
    const fixed = mockModel(GOOD_SUMMARY);
    let summarizeCalls = 0;
    const prompts: string[] = [];
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        summarizeCalls++;
        prompts.push(JSON.stringify(options.prompt));
        return summarizeCalls === 1 ? brokenHeadline.doStream(options) : fixed.doStream(options);
      },
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    await new MockActivityEnvironment().run(acts.summarizeStory, { storyId });

    expect(summarizeCalls).toBe(2);
    expect(prompts[1]).toContain('Chinese headline');
    expect(prompts[1]).toContain('is empty or malformed');
    expect(
      deps.db
        .select()
        .from(schema.llmCalls)
        .all()
        .map((c) => c.purpose),
    ).toEqual(['summarize', 'summarize-repair']);
    expect(deps.db.select().from(schema.summaries).all()[0]?.headlineZh).toBe('英伟达营收创纪录');
  });

  test('checkSummary rejects a malformed headline deterministically without calling the checker model', async () => {
    let checkCalls = 0;
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async () => {
        checkCalls++;
        throw new Error('checker model should not be called');
      },
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    deps.db
      .insert(schema.summaries)
      .values({
        storyId,
        promptVersion: PROMPT_VERSION,
        model: 'mock-model',
        ...JSON.parse(GOOD_SUMMARY),
        headlineZh: ', ',
      })
      .run();

    const verdict = await new MockActivityEnvironment().run(acts.checkSummary, { storyId });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual([expect.stringContaining('Chinese headline (", ") is empty or malformed')]);
    expect(checkCalls).toBe(0);
  });

  test('checkSummary combines lingering number findings with the model check instead of skipping the model', async () => {
    const badSummary = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'Nvidia reported 999 million in quarterly revenue.',
        summaryZh: '英伟达公布季度营收。',
      }),
    );
    const checkFail = mockModel(
      JSON.stringify({
        problems: [
          {
            claim: 'quarterly revenue',
            sourceSays: 'annual revenue',
            mismatch: 'source says annual, not quarterly',
            kind: 'contradicts',
            isError: true,
          },
        ],
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) =>
        JSON.stringify(options.prompt).includes('fact-checker')
          ? checkFail.doStream(options)
          : badSummary.doStream(options),
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    const verdict = await env.run(acts.checkSummary, { storyId });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toHaveLength(2);
    expect(verdict.problems[0]).toContain('"999 million"');
    expect(verdict.problems[1]).toContain('"quarterly revenue"');
    expect(
      deps.db
        .select()
        .from(schema.llmCalls)
        .all()
        .filter((c) => c.purpose === 'check'),
    ).toHaveLength(1);
  });

  test('checkSummary fails on number findings alone when the model checker is clean, and keeps ignored findings', async () => {
    const badSummary = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'Nvidia reported 999 million in quarterly revenue.',
        summaryZh: '英伟达公布季度营收。',
      }),
    );
    const checkMixed = mockModel(
      JSON.stringify({
        problems: [
          {
            claim: 'quarterly revenue',
            sourceSays: 'annual revenue',
            mismatch: 'source says annual, not quarterly',
            kind: 'contradicts',
            isError: true,
          },
          {
            claim: 'a claim the summary never makes',
            sourceSays: 'nothing',
            mismatch: 'not stated',
            kind: 'not-stated',
            isError: true,
          },
        ],
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) =>
        JSON.stringify(options.prompt).includes('fact-checker')
          ? checkMixed.doStream(options)
          : badSummary.doStream(options),
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    const verdict = await env.run(acts.checkSummary, { storyId });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems[0]).toContain('"999 million"');
    expect(verdict.problems[1]).toContain('"quarterly revenue"');
    expect(verdict.ignored).toHaveLength(1);
  });

  test('checkSummary with a clean model verdict still fails on the number findings alone', async () => {
    const badSummary = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'Nvidia reported 999 million in quarterly revenue.',
        summaryZh: '英伟达公布季度营收。',
      }),
    );
    const checkClean = mockModel(JSON.stringify({ problems: [] }));
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) =>
        JSON.stringify(options.prompt).includes('fact-checker')
          ? checkClean.doStream(options)
          : badSummary.doStream(options),
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    const verdict = await env.run(acts.checkSummary, { storyId });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toHaveLength(1);
    expect(verdict.problems[0]).toContain('"999 million"');
  });

  test('checkSummary fails on a qualifier mismatch reported in problems using the paired number context', async () => {
    const summaryWithBound = mockModel(
      JSON.stringify({
        ...JSON.parse(GOOD_SUMMARY),
        summaryEn: 'Over 30 teams entered the robotics contest.',
        summaryZh: '超 30 支队伍参加了机器人比赛。',
      }),
    );
    const checkReply = mockModel(
      JSON.stringify({
        problems: [
          {
            claim: 'Over 30 teams',
            sourceSays: '30 teams',
            mismatch: 'adds "over" to an exact count',
            kind: 'overstated',
            isError: true,
          },
        ],
      }),
    );
    const checkPrompts: string[] = [];
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const serialized = JSON.stringify(options.prompt);
        if (serialized.includes('fact-checker')) {
          checkPrompts.push(serialized);
          return checkReply.doStream(options);
        }
        return summaryWithBound.doStream(options);
      },
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    deps.db.update(schema.articles).set({ excerpt: '共有 30 支队伍参赛。' }).run();
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    const verdict = await env.run(acts.checkSummary, { storyId });
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toHaveLength(1);
    expect(verdict.problems[0]).toContain('"Over 30 teams"');
    expect(checkPrompts[0]).toContain('Numbers to verify');
    expect(checkPrompts[0]).not.toContain('2,200');
  });
});

test('the check prompt tells the checker to judge dates against the sources and pairs numbers side by side', () => {
  const prompt = buildCheckPrompt(
    [{ title: 'T', excerpt: 'On 25 November 2026 the lab hit up to 2,200 tokens/s.', source: 'S' }],
    {
      headlineEn: 'H',
      summaryEn: 'On 25 November 2026 the lab reached up to 2,200 tokens/s.',
      whyEn: '',
      headlineZh: 'H',
      summaryZh: '该实验室推理速度最高可达 2200 Token/s。',
      whyZh: '',
    },
  );
  expect(prompt).toContain('Judge dates only against the sources');
  expect(prompt).toContain('a date that seems to be in the future is correct if the sources state it');
  expect(prompt).toContain('leaving details out (omitting a count, a name, or some items of a list)');
  expect(prompt).toContain('Numbers to verify');
  expect(prompt).toContain('2,200');
  expect(prompt).toContain('最高可达 2200 Token/s');
});

test('the rewrite prompt tells the writer not to echo checker speculation as negative claims', () => {
  const prompt = buildPrompt([{ title: 'T', excerpt: 'E', source: 'S' }], 'audience', '- some problem');
  expect(prompt).toContain('do not add negative claims or speculation from the checker notes');
});

test('the rewrite is deletion-first, keeps languages aligned, and treats checker notes as no source (2026-12-14 stories 306 and 311)', () => {
  const prompt = buildPrompt([{ title: 'T', excerpt: 'E', source: 'S' }], 'audience', '- some problem');
  expect(prompt).toContain('delete the claim, or replace it with wording the sources above state');
  expect(prompt).toContain('apply the same fix to the other language if it repeats that claim');
  expect(prompt).toContain('They are not a source and may themselves be wrong');
  expect(prompt).toContain('never copy a date, number, name, attribution or cause from them');
  // The checker is asked for the sources' own words, so verdictFromCheck can verify them.
  expect(
    buildCheckPrompt([{ title: 'T', excerpt: 'E', source: 'S' }], {
      headlineEn: 'H',
      summaryEn: 'S',
      whyEn: '',
      headlineZh: '标题',
      summaryZh: '摘要',
      whyZh: '',
    }),
  ).toContain('copied exactly in their own language (never a paraphrase or a translation)');
});

test('summarizeStory repairs a source-material attribution slip in place before checkSummary runs (2026-12-30 story-544)', async () => {
  const metaSummary = mockModel(
    JSON.stringify({
      ...JSON.parse(GOOD_SUMMARY),
      summaryEn: 'According to the article title, Nvidia reported record quarterly revenue.',
    }),
  );
  const fixed = mockModel(GOOD_SUMMARY);
  let calls = 0;
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async (options) => {
      calls++;
      prompts.push(JSON.stringify(options.prompt));
      return calls === 1 ? metaSummary.doStream(options) : fixed.doStream(options);
    },
  });
  const deps = testDeps({ model });
  const acts = createActivities(deps);
  await acts.listSources();
  const storyId = seedStory(deps);

  await new MockActivityEnvironment().run(acts.summarizeStory, { storyId });

  expect(calls).toBe(2);
  expect(prompts[1]).toContain('describes the source material');
  expect(prompts[1]).toContain('According to the article title');
  expect(prompts[1]).toContain('Previous draft:');
  expect(
    deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .map((c) => c.purpose),
  ).toEqual(['summarize', 'summarize-repair']);
  expect(deps.db.select().from(schema.summaries).all()[0]?.summaryEn).not.toContain('According to the article title');
});

test('summarizeStory exits repair early on no progress or already-reported feedback, drops saysNothing prior, and deduplicates repairFeedback', async () => {
  const emptyMeta = mockModel(
    JSON.stringify({
      ...JSON.parse(GOOD_SUMMARY),
      headlineEn: 'Title-only listing lacks body text',
      summaryEn: 'The excerpt section contains no text.',
    }),
  );
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async (options) => {
      prompts.push(JSON.stringify(options.prompt));
      return emptyMeta.doStream(options);
    },
  });
  const deps = testDeps({ model });
  const acts = createActivities(deps);
  await acts.listSources();
  const storyId = seedStory(deps);
  const env = new MockActivityEnvironment();

  // Initial call: 1 summarize + 1 summarize-repair (breaks on no progress instead of burning a 2nd repair),
  // and saysNothing omits Previous draft so the repair does not anchor to an empty meta-summary.
  await env.run(acts.summarizeStory, { storyId });
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain('describes the source material');
  expect(prompts[1]).not.toContain('Previous draft:');

  const verdict = await env.run(acts.checkSummary, { storyId });
  expect(verdict.ok).toBe(false);

  // Rewrite call with the same deterministic problem in feedback: skips in-activity repair completely (1 call).
  const feedback = verdict.problems.map((p) => `- ${p}`).join('\n');
  await env.run(acts.summarizeStory, { storyId, feedback });
  expect(prompts).toHaveLength(3);
  expect(prompts[2]).not.toContain('Previous draft:');
  expect(
    deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .map((c) => c.purpose),
  ).toEqual(['summarize', 'summarize-repair', 'summarize']);

  // When a rewrite keeps one prior deterministic fault AND adds a new one alongside a model-check note,
  // repair runs once and filters the already-covered deterministic line out of "Keep these fixes...".
  const mixedDraft = mockModel(
    JSON.stringify({
      ...JSON.parse(GOOD_SUMMARY),
      headlineZh: ', ',
      summaryEn: 'Nvidia reported 999 million in quarterly revenue.',
    }),
  );
  const fixedDraft = mockModel(GOOD_SUMMARY);
  let rewriteCalls = 0;
  const rewritePrompts: string[] = [];
  const deps2 = testDeps({
    model: new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        rewriteCalls++;
        const text = options.prompt
          .flatMap((m) =>
            typeof m.content === 'string' ? [m.content] : m.content.map((p) => ('text' in p ? p.text : '')),
          )
          .join('\n');
        rewritePrompts.push(text);
        return rewriteCalls === 1 ? mixedDraft.doStream(options) : fixedDraft.doStream(options);
      },
    }),
  });
  const acts2 = createActivities(deps2);
  await acts2.listSources();
  const storyId2 = seedStory(deps2);
  const repeatedFault =
    '"999 million" is not a figure any source states. Use the sources\' own figure, or leave the number out.';
  const modelNote =
    '"record quarterly revenue": the sources give no revenue figure (sources: not stated in the sources)';
  await env.run(acts2.summarizeStory, {
    storyId: storyId2,
    feedback: `- ${repeatedFault}\n- ${modelNote}`,
  });

  expect(rewriteCalls).toBe(2);
  expect(rewritePrompts[1]).toContain('Chinese headline');
  expect(rewritePrompts[1]).toContain('Keep these fixes from the earlier check too:');
  expect(rewritePrompts[1]).toContain(modelNote);
  expect(rewritePrompts[1]?.split(repeatedFault)).toHaveLength(2);
});

describe('checkVocabulary', () => {
  const summaryWith = (vocabulary: { term: string; definitionEn: string; glossZh: string }[]) =>
    mockModel(JSON.stringify({ ...JSON.parse(GOOD_SUMMARY), vocabulary }));
  const CARDS = [
    { term: 'revenue', definitionEn: 'Money a company earns', glossZh: '营收' },
    { term: 'AI chip', definitionEn: 'A chip that writes news headlines', glossZh: 'AI 芯片' },
    { term: 'Nvidia', definitionEn: '[Brand/Product Name]', glossZh: '[品牌/产品名称]' },
  ];
  /** Summaries come from `summaryWith`; the vocabulary check answers with `check` (or throws). */
  const dispatching = (check: string | Error) => {
    const summary = summaryWith(CARDS);
    const checker = typeof check === 'string' ? mockModel(check) : undefined;
    return new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        if (!JSON.stringify(options.prompt).includes('vocabulary card checker')) return summary.doStream(options);
        if (!checker) throw check;
        return checker.doStream(options);
      },
    });
  };
  const setup = async (check: string | Error) => {
    const deps = testDeps({ model: dispatching(check) });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });
    return { deps, acts, env, storyId };
  };
  const verdicts = (deps: ReturnType<typeof testDeps>) =>
    deps.db.select().from(schema.vocabularyVerdicts).orderBy(schema.vocabularyVerdicts.position).all();
  const shownTerms = (deps: ReturnType<typeof testDeps>) =>
    getEditionStories(deps.db, '2026-11-22')[0]?.vocabulary.map((v) => v.term);

  const MODEL_ANSWER = JSON.stringify({
    cards: [
      { n: 1, isName: false, reason: 'correct', ok: true },
      { n: 2, isName: false, reason: 'chips do not write headlines', ok: false },
    ],
  });

  test('drops bad cards one by one, stores every verdict, and publishes only passed cards', async () => {
    const { deps, acts, env, storyId } = await setup(MODEL_ANSWER);

    const { dropped } = await env.run(acts.checkVocabulary, { storyId });

    expect(dropped).toEqual([
      { storyId, term: 'AI chip', status: 'failed', reason: 'chips do not write headlines' },
      { storyId, term: 'Nvidia', status: 'failed', reason: 'placeholder instead of a definition' },
    ]);
    expect(verdicts(deps)).toMatchObject([
      { term: 'revenue', status: 'passed', checker: 'model', model: 'mock-model' },
      { term: 'AI chip', status: 'failed', checker: 'model' },
      { term: 'Nvidia', status: 'failed', checker: 'rule', model: null },
    ]);
    expect(shownTerms(deps)).toEqual(['revenue']);
    // The summary itself is untouched.
    expect(deps.db.select().from(schema.summaries).all()[0]?.vocabulary).toHaveLength(3);
    const calls = deps.db.select().from(schema.llmCalls).all();
    expect(calls.filter((c) => c.purpose === 'vocabulary-check')).toMatchObject([{ ok: true }]);

    // A retry judges nothing twice and reports the same drops.
    expect((await env.run(acts.checkVocabulary, { storyId })).dropped).toEqual(dropped);
    expect(deps.db.select().from(schema.llmCalls).all()).toHaveLength(calls.length);
  });

  test('a card the model leaves out stays unchecked and unpublished', async () => {
    const { deps, acts, env, storyId } = await setup(
      JSON.stringify({ cards: [{ n: 2, isName: false, reason: 'correct', ok: true }] }),
    );

    const { dropped } = await env.run(acts.checkVocabulary, { storyId });

    expect(dropped.map((d) => [d.term, d.status])).toEqual([
      ['revenue', 'unchecked'],
      ['Nvidia', 'failed'],
    ]);
    expect(shownTerms(deps)).toEqual(['AI chip']);
  });

  test('conflicting answers for one card resolve to the failing one', async () => {
    const { acts, env, storyId } = await setup(
      JSON.stringify({
        cards: [
          { n: 1, isName: false, reason: 'fine', ok: true },
          { n: 1, isName: false, reason: 'wrong sense', ok: false },
          { n: 2, isName: false, reason: 'correct', ok: true },
        ],
      }),
    );

    const { dropped } = await env.run(acts.checkVocabulary, { storyId });
    expect(dropped[0]).toMatchObject({ term: 'revenue', status: 'failed', reason: 'wrong sense' });
  });

  test('a failing model call throws, leaving rule verdicts and unchecked rows behind', async () => {
    const { deps, acts, env, storyId } = await setup(new Error('model is down'));

    await expect(env.run(acts.checkVocabulary, { storyId })).rejects.toThrow();

    expect(verdicts(deps).map((v) => v.status)).toEqual(['unchecked', 'unchecked', 'failed']);
    expect(shownTerms(deps)).toEqual([]);
  });

  test('a summary the check never recorded anything for shows no card', async () => {
    const { deps } = await setup(MODEL_ANSWER);

    expect(deps.db.select().from(schema.summaries).all()[0]?.vocabularyState).toBe('pending');
    expect(shownTerms(deps)).toEqual([]);
  });

  test('a passed verdict does not carry over to a changed card, and stale rows are pruned', async () => {
    const { deps, acts, env, storyId } = await setup(MODEL_ANSWER);
    await env.run(acts.checkVocabulary, { storyId });
    expect(shownTerms(deps)).toEqual(['revenue']);
    // The cards change outside regeneration: a new first card, and the third is gone.
    const changed = [{ term: 'margin', definitionEn: 'Profit left after costs', glossZh: '利润率' }, CARDS[1] as never];
    deps.db.update(schema.summaries).set({ vocabulary: changed }).run();

    expect(shownTerms(deps)).toEqual([]);

    await env.run(acts.checkVocabulary, { storyId });
    expect(verdicts(deps).map((v) => [v.position, v.term, v.status])).toEqual([
      [0, 'margin', 'passed'],
      [1, 'AI chip', 'failed'],
    ]);
    expect(shownTerms(deps)).toEqual(['margin']);
  });

  test('a late model answer changes neither a decided row nor a different card', async () => {
    const { deps, acts, env, storyId } = await setup(
      JSON.stringify({ cards: [1, 2].map((n) => ({ n, isName: false, reason: 'correct', ok: true })) }),
    );
    let release = () => {};
    const answer = new Promise<void>((resolve) => {
      release = resolve;
    });
    const doStream = deps.model as MockLanguageModelV4;
    const original = doStream.doStream.bind(doStream);
    let asked = () => {};
    const modelAsked = new Promise<void>((resolve) => {
      asked = resolve;
    });
    doStream.doStream = async (options) => {
      asked();
      await answer;
      return original(options);
    };
    const running = env.run(acts.checkVocabulary, { storyId });
    await modelAsked;
    // While the model is busy: card 1 is decided elsewhere and card 2's row is replaced.
    deps.db
      .update(schema.vocabularyVerdicts)
      .set({ status: 'failed', reason: 'decided elsewhere' })
      .where(eq(schema.vocabularyVerdicts.position, 0))
      .run();
    deps.db
      .update(schema.vocabularyVerdicts)
      .set({ term: 'GPU', definitionEn: 'A graphics processor' })
      .where(eq(schema.vocabularyVerdicts.position, 1))
      .run();
    release();
    await running;

    expect(verdicts(deps).map((v) => [v.status, v.reason])).toEqual([
      ['failed', 'decided elsewhere'],
      ['unchecked', 'the check did not run'],
      ['failed', 'placeholder instead of a definition'],
    ]);
  });

  test('a meaning guessed from a name is recorded as failed and not published (ClickBench pattern)', async () => {
    const card = {
      term: 'PaperTrail',
      definitionEn: 'A tool for tracking printed documents',
      glossZh: '打印文件追踪工具',
    };
    const reason = 'the excerpts only name PaperTrail; nothing says it tracks documents';
    const summary = summaryWith([card, ...CARDS.slice(0, 2)]);
    const checker = mockModel(
      JSON.stringify({
        cards: [
          { n: 1, isName: true, reason, ok: false },
          { n: 2, isName: false, reason: 'correct', ok: true },
          { n: 3, isName: false, reason: 'correct', ok: true },
        ],
      }),
    );
    const deps = testDeps({
      model: new MockLanguageModelV4({
        modelId: 'mock-model',
        doStream: async (options) =>
          JSON.stringify(options.prompt).includes('vocabulary card checker')
            ? checker.doStream(options)
            : summary.doStream(options),
      }),
    });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);
    const env = new MockActivityEnvironment();
    await env.run(acts.summarizeStory, { storyId });

    await env.run(acts.checkVocabulary, { storyId });

    expect(verdicts(deps)[0]).toMatchObject({ term: 'PaperTrail', status: 'failed', checker: 'model', reason });
    expect(shownTerms(deps)).not.toContain('PaperTrail');
  });

  test('verdicts go with their summary when it is regenerated or discarded', async () => {
    const { deps, acts, env, storyId } = await setup(MODEL_ANSWER);
    await env.run(acts.checkVocabulary, { storyId });

    await env.run(acts.summarizeStory, { storyId, feedback: '- fix it' });
    expect(verdicts(deps)).toEqual([]);
    // The new summary is unchecked again, so it shows no card.
    expect(shownTerms(deps)).toEqual([]);

    await env.run(acts.checkVocabulary, { storyId });
    await env.run(acts.discardSummary, { storyId });
    expect(verdicts(deps)).toEqual([]);
  });
});

test('(2026-12-16 Layer F) a thin last-resort story gets the title-only brief: one sentence, no analysis, no cards', async () => {
  const eager = { ...JSON.parse(GOOD_SUMMARY), whyEn: 'It matters.', whyZh: '很重要。', importance: 5 };
  const prompts: string[] = [];
  const writer = mockModel(JSON.stringify(eager));
  const model = new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async (options) => {
      prompts.push(JSON.stringify(options.prompt));
      return writer.doStream(options);
    },
  });
  const deps = testDeps({ model });
  const acts = createActivities(deps);
  await acts.listSources();
  const storyId = seedStory(deps);
  // A qbitai-style tagline (synthetic) left after the page fetch failed: 8 Han characters.
  deps.db.update(schema.articles).set({ excerpt: '专为本地部署而生' }).run();

  await new MockActivityEnvironment().run(acts.summarizeStory, { storyId });

  expect(prompts[0]).toContain('These sources give only a title and a line of text.');
  expect(deps.db.select().from(schema.summaries).all()).toMatchObject([
    { whyEn: '', whyZh: '', importance: 2, vocabulary: [] },
  ]);
});

test('a title-only story keeps no analysis and no cards, whatever the writer returns', async () => {
  const eager = { ...JSON.parse(GOOD_SUMMARY), whyEn: 'It matters.', whyZh: '很重要。', importance: 5 };
  const deps = testDeps({ model: mockModel(JSON.stringify(eager)) });
  const acts = createActivities(deps);
  await acts.listSources();
  const storyId = seedStory(deps);
  deps.db.update(schema.articles).set({ excerpt: '' }).run();

  await new MockActivityEnvironment().run(acts.summarizeStory, { storyId });

  expect(deps.db.select().from(schema.summaries).all()).toMatchObject([
    { whyEn: '', whyZh: '', importance: 2, vocabulary: [] },
  ]);
});

test('a checker attribution the sources do not contain never reaches the rewrite prompt (2026-12-14 story-306)', async () => {
  // GOOD_SUMMARY's claim, checked against the seeded excerpt; the checker "explains" with a component
  // the excerpt never names, assembled into an attribution (made-up stand-in for the PDD poison).
  const poisonedCheck = mockModel(
    JSON.stringify({
      problems: [
        {
          claim: 'record quarterly revenue driven by demand for AI chips',
          sourceSays: 'The source credits the record to the HexaLink interconnect, not chip demand',
          mismatch: 'credits the record to the wrong driver',
          kind: 'wrong-actor',
          isError: true,
        },
      ],
    }),
  );
  const writerPrompts: string[] = [];
  const summary = mockModel(GOOD_SUMMARY);
  const model = new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async (options) => {
      const prompt = JSON.stringify(options.prompt);
      if (prompt.includes('fact-checker')) return poisonedCheck.doStream(options);
      writerPrompts.push(prompt);
      return summary.doStream(options);
    },
  });
  const deps = testDeps({ model });
  const acts = createActivities(deps);
  await acts.listSources();
  const storyId = seedStory(deps);
  const env = new MockActivityEnvironment();
  await env.run(acts.summarizeStory, { storyId });

  const verdict = await env.run(acts.checkSummary, { storyId });
  expect(verdict.ok).toBe(false);
  expect(verdict.problems.join('\n')).not.toContain('HexaLink');
  expect(verdict.withheld).toEqual([expect.stringContaining('HexaLink')]);

  // The workflow's rewrite feedback is exactly the problems list.
  await env.run(acts.summarizeStory, { storyId, feedback: verdict.problems.map((p) => `- ${p}`).join('\n') });
  expect(writerPrompts).toHaveLength(2);
  expect(writerPrompts[1]).toContain('record quarterly revenue driven by demand for AI chips');
  expect(writerPrompts[1]).not.toContain('HexaLink');
});

import {
  HOSTED_MODEL_TIMEOUT_MS,
  LLM_ACTIVITY_TIMEOUT_MS,
  LOCAL_MODEL_BUDGET_MS,
  SCRIPT_ACTIVITY_TIMEOUT_MS,
  SCRIPT_MODEL_TIMEOUT_MS,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { chainFor, describeModelChains, modelChainWarnings, roleSpecs } from '../src/activities/deps.ts';
import { createActivities } from '../src/activities/index.ts';
import { loadNewsroomConfig } from '../src/config.ts';
import { generateStructured, type ModelChoice, modelChain, thinkingOptions } from '../src/models.ts';
import { mockModel, testDeps } from './helpers.ts';

const Answer = z.object({ answer: z.string() });
const GOOD = mockModel(JSON.stringify({ answer: 'yes' }));

const failing = () =>
  new MockLanguageModelV4({
    doStream: async () => {
      throw new Error('provider is down');
    },
  });
/** A model that never answers and gives up only when its signal aborts. */
const hanging = (asked: () => void = () => {}) =>
  new MockLanguageModelV4({
    doStream: ({ abortSignal }) =>
      new Promise<never>((_, reject) => {
        asked();
        abortSignal?.addEventListener('abort', () => reject(abortSignal.reason), { once: true });
      }),
  });

function run(chain: ModelChoice[], env = new MockActivityEnvironment()) {
  const deps = testDeps();
  const result = env.run(() =>
    generateStructured({ db: deps.db, chain, schema: Answer, prompt: 'q', purpose: 'test' }),
  );
  const calls = () =>
    deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .map((c) => [c.model, c.ok]);
  return { result, calls };
}

describe('the model chain', () => {
  test.each([
    ['fails', failing()],
    ['answers with something that does not parse', mockModel('not json')],
    ['answers with the wrong shape', mockModel(JSON.stringify({ other: 1 }))],
  ])('moves on when a model %s', async (_, first) => {
    const { result, calls } = run([
      { name: 'first', model: first },
      { name: 'second', model: GOOD },
    ]);

    await expect(result).resolves.toEqual({ object: { answer: 'yes' }, modelName: 'second' });
    expect(calls()).toEqual([
      ['first', false],
      ['second', true],
    ]);
  });

  test('moves on when a model exceeds its timeout', async () => {
    const { result, calls } = run([
      { name: 'slow', model: hanging(), timeoutMs: 20 },
      { name: 'second', model: GOOD },
    ]);

    await expect(result).resolves.toMatchObject({ modelName: 'second' });
    expect(calls()).toEqual([
      ['slow', false],
      ['second', true],
    ]);
  });

  test('throws the last error when every model fails', async () => {
    const { result, calls } = run([
      { name: 'first', model: mockModel('not json') },
      { name: 'second', model: failing() },
    ]);

    await expect(result).rejects.toThrow();
    expect(calls()).toEqual([
      ['first', false],
      ['second', false],
    ]);
  });

  test('cancellation stops the chain instead of falling back', async () => {
    const env = new MockActivityEnvironment();
    const { result, calls } = run(
      [
        { name: 'first', model: hanging(() => env.cancel()) },
        { name: 'second', model: GOOD },
      ],
      env,
    );

    await expect(result).rejects.toThrow();
    expect(calls()).toEqual([['first', false]]);
  });

  test('a role whose only models are hosted falls back to the local model without a key', () => {
    const empty = modelChain(['google:gemini-3.8-flash', 'google:gemini-3.5-flash-lite'], {});
    expect(empty).toEqual([]);
    const deps = testDeps({ models: { script: empty } });

    expect(chainFor(deps, 'script').map((c) => c.name)).toEqual([deps.modelName]);
  });

  test('a deepseek spec joins the chain only with its own key, and thinking maps per provider', () => {
    const specs = ['deepseek:deepseek-flash', 'google:gemini-3.8-flash', 'ollama:local-model'];
    expect(modelChain(specs, { GOOGLE_GENERATIVE_AI_API_KEY: 'g' }).map((c) => c.name)).toEqual([
      'gemini-3.8-flash',
      'local-model',
    ]);
    const chain = modelChain(specs, { DEEPSEEK_API_KEY: 'd' });
    expect(chain.map((c) => [c.name, c.provider])).toEqual([
      ['deepseek-flash', 'deepseek'],
      ['local-model', 'ollama'],
    ]);
    expect(chain[0]?.timeoutMs).toBe(HOSTED_MODEL_TIMEOUT_MS);

    expect(thinkingOptions('deepseek', 'minimal')).toEqual({ deepseek: { thinking: { type: 'disabled' } } });
    expect(thinkingOptions('deepseek', 'medium')).toEqual({
      deepseek: { thinking: { type: 'enabled' }, reasoningEffort: 'low' },
    });
    expect(thinkingOptions('google', 'medium')).toEqual({ google: { thinkingConfig: { thinkingLevel: 'medium' } } });
    expect(thinkingOptions('ollama', 'high')).toBeUndefined();
    expect(() => modelChain(['openai:gpt'], {})).toThrow(/deepseek:/);
  });

  test('the startup line names models and never a key', () => {
    const env = { GOOGLE_GENERATIVE_AI_API_KEY: 'not-a-real-key' };
    const deps = testDeps({ models: { writer: modelChain(['google:hosted-model', 'ollama:local-model'], env) } });

    const line = describeModelChains(deps);

    expect(line).toContain('writer=hosted-model > local-model');
    expect(line).toContain(`script=${deps.modelName}`);
    expect(line).not.toContain('not-a-real-key');
  });

  test('every configured chain fits inside one activity attempt', () => {
    for (const [role, specs] of Object.entries(loadNewsroomConfig().models)) {
      const hosted = specs.filter((s) => !s.startsWith('ollama:')).length;
      // A hosted-only chain still ends on the local model when it has no key,
      // but then none of the hosted timeouts are spent.
      const worst = hosted * HOSTED_MODEL_TIMEOUT_MS + LOCAL_MODEL_BUDGET_MS;
      expect(worst, role).toBeLessThanOrEqual(LLM_ACTIVITY_TIMEOUT_MS);
    }
  });

  test('every configured model has a price, so pnpm status counts its text spend', () => {
    const { models, prices } = loadNewsroomConfig();
    for (const spec of Object.values(models).flat()) {
      const name = spec.slice(spec.indexOf(':') + 1);
      expect(prices[name], spec).toBeDefined();
      // Local models run on the Mac and cost nothing.
      if (spec.startsWith('ollama:'))
        expect(prices[name], spec).toEqual({ usdPerMillionInput: 0, usdPerMillionOutput: 0 });
    }
  });

  test('the podcast script chains fit inside one script activity attempt', () => {
    const { checker, script, scriptChecker = checker } = loadNewsroomConfig().models;
    const hosted = (specs: string[]) => specs.filter((s) => !s.startsWith('ollama:')).length;
    // Writing a script is two calls (plan, then script); a check is one.
    expect(2 * hosted(script) * SCRIPT_MODEL_TIMEOUT_MS).toBeLessThan(SCRIPT_ACTIVITY_TIMEOUT_MS);
    expect(hosted(scriptChecker) * SCRIPT_MODEL_TIMEOUT_MS).toBeLessThan(SCRIPT_ACTIVITY_TIMEOUT_MS);
  });

  test('NEWSROOM_HOSTED_ROLES overrides NEWSROOM_LOCAL_ONLY per role, and local fallback keeps thinking disabled for structured output', () => {
    const { models } = loadNewsroomConfig();
    expect(roleSpecs(models, { NEWSROOM_LOCAL_ONLY: '1', NEWSROOM_HOSTED_ROLES: 'all' })).toEqual(models);
    expect(roleSpecs(models, { NEWSROOM_LOCAL_ONLY: '1', NEWSROOM_HOSTED_ROLES: 'writer,checker' })).toEqual({
      writer: models.writer,
      checker: models.checker,
    });
    const deps = testDeps();
    expect(chainFor(deps, 'writer')[0]?.providerOptions).toEqual({ ollama: { think: false } });
    expect(chainFor(deps, 'checker')[0]?.providerOptions).toEqual({ ollama: { think: false } });
  });
});

// Reviewer F: Tier 1 runs the llm worker three activities wide; local model calls must still take turns.
describe('one local model call at a time (plan Section 4.4) under Tier 1 llm concurrency 3', () => {
  /** A model that counts how many of its calls are in flight at once. */
  function counting(answer: string) {
    const state = { inFlight: 0, peak: 0 };
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        state.inFlight++;
        state.peak = Math.max(state.peak, state.inFlight);
        await new Promise((resolve) => setTimeout(resolve, 25));
        state.inFlight--;
        return mockModel(answer).doStream(options);
      },
    });
    return { state, model };
  }
  const three = async (choice: ModelChoice) => {
    const deps = testDeps();
    await Promise.all(
      [1, 2, 3].map(() =>
        new MockActivityEnvironment().run(() =>
          generateStructured({ db: deps.db, chain: [choice], schema: Answer, prompt: 'q', purpose: 'test' }),
        ),
      ),
    );
    return deps;
  };

  test('a hosted outage that sends three activities to the local model runs them one after another', async () => {
    const local = counting(JSON.stringify({ answer: 'yes' }));
    await three({ name: 'newsroom-qwen', provider: 'ollama', model: local.model });
    expect(local.state.peak).toBe(1);
    // chainFor's fallback (no provider) is the local model too.
    const fallback = counting(JSON.stringify({ answer: 'yes' }));
    await three({ name: 'mock-model', model: fallback.model });
    expect(fallback.state.peak).toBe(1);
    // Hosted calls keep the worker's concurrency.
    const hosted = counting(JSON.stringify({ answer: 'yes' }));
    await three({ name: 'deepseek-flash', provider: 'deepseek', model: hosted.model });
    expect(hosted.state.peak).toBe(3);
  });

  test('the always-local Hacker News check takes its turn with the other local calls', async () => {
    const local = counting('yes');
    const deps = testDeps({ model: local.model });
    const acts = createActivities(deps);
    await acts.listSources();
    const ids = [1, 2, 3].map(
      (n) =>
        deps.db
          .insert(schema.articles)
          .values({
            sourceId: 'hackernews',
            canonicalUrl: `https://a.test/hn-${n}`,
            title: `Story ${n} about language models`,
            excerpt: '',
            firstSeenAt: '2026-11-22T12:00:00.000Z',
          })
          .returning({ id: schema.articles.id })
          .get().id,
    );
    await Promise.all(
      ids.map((articleId) => new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId })),
    );
    expect(local.state.peak).toBe(1);
  });

  test('a call cancelled while it waits records nothing and does not hold up the next one', async () => {
    const deps = testDeps();
    const holder = new MockActivityEnvironment();
    const busy = holder.run(() =>
      generateStructured({
        db: deps.db,
        chain: [{ name: 'local', provider: 'ollama', model: hanging() }],
        schema: Answer,
        prompt: 'q',
        purpose: 'test',
      }),
    );
    const waiter = new MockActivityEnvironment();
    const waiting = waiter.run(() =>
      generateStructured({
        db: deps.db,
        chain: [{ name: 'waiting', provider: 'ollama', model: GOOD }],
        schema: Answer,
        prompt: 'q',
        purpose: 'test',
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    waiter.cancel();
    await expect(waiting).rejects.toThrow();
    holder.cancel();
    await expect(busy).rejects.toThrow();
    const after = new MockActivityEnvironment().run(() =>
      generateStructured({
        db: deps.db,
        chain: [{ name: 'after', provider: 'ollama', model: GOOD }],
        schema: Answer,
        prompt: 'q',
        purpose: 'test',
      }),
    );
    await expect(after).resolves.toMatchObject({ modelName: 'after' });
    expect(
      deps.db
        .select()
        .from(schema.llmCalls)
        .all()
        .map((c) => [c.model, c.ok]),
    ).toEqual([
      ['local', false],
      ['after', true],
    ]);
  });
});

describe('tier selection (proposal 2.3)', () => {
  const { models } = loadNewsroomConfig();

  test('the Tier 1 checker stays cross-family for as long as possible', () => {
    expect(models.writer).toEqual(['deepseek:deepseek-flash', 'google:gemini-3.5-flash-lite', 'ollama:newsroom-qwen']);
    expect(models.checker).toEqual([
      'google:gemini-3.8-flash',
      'google:gemini-3.5-flash-lite',
      'deepseek:deepseek-flash',
      'ollama:newsroom-qwen',
    ]);
  });

  test('NEWSROOM_HOSTED_ROLES: any case and spacing, "none", and a typo is reported, never silently local', () => {
    const warnings: string[] = [];
    const warn = (m: string) => warnings.push(m);
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: ' Writer , CHECKER ' }, warn)).toEqual({
      writer: models.writer,
      checker: models.checker,
    });
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'ALL', NEWSROOM_LOCAL_ONLY: '1' }, warn)).toEqual(models);
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'none' }, warn)).toBeUndefined();
    // Tier 2: local writer, hosted judge.
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'checker', NEWSROOM_LOCAL_ONLY: '1' }, warn)).toEqual({
      checker: models.checker,
    });
    expect(warnings).toEqual([]);
    // A typo keeps the known roles and says what it ignored.
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'writer,chekcer' }, warn)).toEqual({ writer: models.writer });
    expect(warnings).toEqual([expect.stringContaining('ignoring unknown role chekcer')]);
    // A value with no known role falls back to NEWSROOM_LOCAL_ONLY instead of moving every role local.
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'writers' }, warn)).toEqual(models);
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'writers', NEWSROOM_LOCAL_ONLY: '1' }, warn)).toBeUndefined();
    expect(warnings).toHaveLength(3);
    // "none" combined with anything else is contradictory: reported, and none wins,
    // so a half-edited value never turns hosted calls on.
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'none,writer' }, warn)).toBeUndefined();
    expect(roleSpecs(models, { NEWSROOM_HOSTED_ROLES: 'all,none' }, warn)).toBeUndefined();
    expect(warnings).toHaveLength(5);
    expect(warnings[3]).toContain('"none" cannot be combined with writer');
  });

  test('a missing key that leaves the checker on the writer\u2019s own model is reported at startup', () => {
    const tier1 = (env: NodeJS.ProcessEnv) =>
      testDeps({ models: { writer: modelChain(models.writer, env), checker: modelChain(models.checker, env) } });
    expect(modelChainWarnings(tier1({ DEEPSEEK_API_KEY: 'd', GOOGLE_GENERATIVE_AI_API_KEY: 'g' }))).toEqual([]);
    expect(modelChainWarnings(tier1({ DEEPSEEK_API_KEY: 'd' }))).toEqual([
      expect.stringContaining("writer's own model (deepseek-flash)"),
    ]);
    // Tier 3 checks with the local model on purpose: nothing to report.
    expect(modelChainWarnings(tier1({}))).toEqual([]);
  });
});

describe('the hosted text budget', () => {
  test('once the month reaches the cap every role runs on its local models, until the month ends', () => {
    const env = { DEEPSEEK_API_KEY: 'd', GOOGLE_GENERATIVE_AI_API_KEY: 'g' };
    const { models, prices } = loadNewsroomConfig();
    const deps = testDeps({
      models: { writer: modelChain(models.writer, env), script: modelChain(models.script, env) },
      textBudget: { monthlyCapUsd: 1, prices },
    });
    expect(chainFor(deps, 'writer').map((c) => c.name)).toEqual([
      'deepseek-flash',
      'gemini-3.5-flash-lite',
      'newsroom-qwen',
    ]);
    // 1M output tokens of deepseek-flash at 1.2 USD per million passes the 1 USD cap (NOW is 2026-11-22).
    deps.db
      .insert(schema.llmCalls)
      .values({
        purpose: 'summarize',
        model: 'deepseek-flash',
        inputTokens: 0,
        outputTokens: 1_000_000,
        ms: 1,
        ok: true,
        createdAt: '2026-11-22T11:00:00.000Z',
      })
      .run();
    expect(chainFor(deps, 'writer').map((c) => c.name)).toEqual(['newsroom-qwen']);
    // A hosted-only chain falls back to the local model.
    expect(chainFor(deps, 'script').map((c) => c.name)).toEqual([deps.modelName]);
    // A new month starts uncapped.
    const nextMonth = { ...deps, now: () => new Date('2026-12-01T12:00:00Z') };
    expect(chainFor(nextMonth, 'writer').map((c) => c.name)).toEqual([
      'deepseek-flash',
      'gemini-3.5-flash-lite',
      'newsroom-qwen',
    ]);
  });
});

describe('a failed stream keeps its real cause (2026-12-20 sandbox: Ollama stopped, every failure said "No output generated")', () => {
  const refused = () =>
    new MockLanguageModelV4({
      doStream: async () => {
        throw new Error('Cannot connect to API: connect ECONNREFUSED 127.0.0.1:11434');
      },
    });

  test('generateStructured throws the provider error, not the stream wrapper', async () => {
    const { result } = run([{ name: 'local', model: refused() }]);
    await expect(result).rejects.toThrow(/ECONNREFUSED 127\.0\.0\.1:11434/);
  });

  test('the Hacker News relevance check throws the provider error, once per attempt', async () => {
    let asked = 0;
    const model = new MockLanguageModelV4({
      doStream: async () => {
        asked++;
        throw new Error('Cannot connect to API: connect ECONNREFUSED 127.0.0.1:11434');
      },
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = deps.db
      .insert(schema.articles)
      .values({ sourceId: 'hackernews', canonicalUrl: 'https://example.com/novamodel', title: 'NovaModel ships' })
      .returning({ id: schema.articles.id })
      .get().id;
    await expect(new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId })).rejects.toThrow(
      /ECONNREFUSED 127\.0\.0\.1:11434/,
    );
    expect(asked).toBe(1);
    expect(deps.db.select().from(schema.llmCalls).all()).toMatchObject([{ purpose: 'hn-filter', ok: false }]);
  });

  test('cancelling the Hacker News check stays a cancellation, not a stream failure', async () => {
    const env = new MockActivityEnvironment();
    const deps = testDeps({ model: hanging(() => env.cancel()) });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = deps.db
      .insert(schema.articles)
      .values({ sourceId: 'hackernews', canonicalUrl: 'https://example.com/cancelled', title: 'NovaModel ships' })
      .returning({ id: schema.articles.id })
      .get().id;
    const err = await env.run(acts.checkHackerNewsArticle, { articleId }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe('CancelledFailure');
  });
});

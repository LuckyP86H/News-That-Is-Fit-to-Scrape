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
import { chainFor, describeModelChains, roleSpecs } from '../src/activities/deps.ts';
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

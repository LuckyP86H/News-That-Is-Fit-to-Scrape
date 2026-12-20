// The language-model seam. Activities ask for a role ('writer', 'checker',
// 'script'), not a vendor: each role is an ordered list of models from
// config/newsroom.json, tried in turn. Adding or swapping a provider changes
// this file and the config, never the activities.
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { HOSTED_MODEL_TIMEOUT_MS } from '@newsroom/core';
import { type Db, schema } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { type LanguageModel, NoOutputGeneratedError, Output, streamText } from 'ai';
import { sql } from 'drizzle-orm';
import { ollama } from 'ollama-ai-provider-v2';
import type { z } from 'zod';

type ProviderOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>;

/** How hard a hosted model thinks before answering; each provider maps it to its own option. */
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

/** The provider-specific options for one thinking level. Local models never think here. */
export function thinkingOptions(provider: string, level: ThinkingLevel): ProviderOptions | undefined {
  if (provider === 'google') return { google: { thinkingConfig: { thinkingLevel: level } } };
  if (provider === 'deepseek') {
    // DeepSeek has no "minimal" or "medium": off, low or high.
    if (level === 'minimal') return { deepseek: { thinking: { type: 'disabled' } } };
    return { deepseek: { thinking: { type: 'enabled' }, reasoningEffort: level === 'high' ? 'high' : 'low' } };
  }
  return undefined;
}

export interface ModelChoice {
  /** Recorded in `llm_calls` and on what the model wrote. */
  name: string;
  /** The spec's provider (`google`, `deepseek`, `ollama`); unset for test models. */
  provider?: string;
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  /** Longest one attempt may run before the next model is tried. Unset: the activity's own timeout. */
  timeoutMs?: number;
}

const HEARTBEAT_EVERY_MS = 5_000;

/** A choice that runs on this machine: Ollama, or a test model with no provider (`chainFor`'s fallback). */
export function isLocalChoice(choice: { provider?: string }): boolean {
  return choice.provider === undefined || choice.provider === 'ollama';
}

let localModelQueue: Promise<void> = Promise.resolve();

/**
 * One local model call at a time in this worker process (plan Section 4.4),
 * whatever the llm worker's concurrency. With a hosted writer the llm worker runs
 * three activities at once, and every one of them reaches the local model when
 * the hosted APIs fail, as does every Hacker News check: unguarded, that is three
 * concurrent requests on a 16 GB Mac. Resolves to the release function once the
 * caller's turn comes; rejects if `signal` aborts first (activity cancellation),
 * leaving the queue intact. Callers keep heartbeating while they wait.
 */
export async function acquireLocalModel(signal?: AbortSignal): Promise<() => void> {
  const previous = localModelQueue;
  let release = () => {};
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  localModelQueue = previous.then(() => mine);
  try {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const onAbort = () => reject(signal?.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      void previous.then(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  } catch (err) {
    release();
    throw err;
  }
  return release;
}

/**
 * Turns `provider:model` specs into model choices. A hosted spec whose key
 * (GOOGLE_GENERATIVE_AI_API_KEY or DEEPSEEK_API_KEY) is missing is left out, so a machine without the key runs on the local model.
 */
export function modelChain(specs: readonly string[], env: NodeJS.ProcessEnv = process.env): ModelChoice[] {
  const chain: ModelChoice[] = [];
  for (const spec of specs) {
    const split = spec.indexOf(':');
    const provider = spec.slice(0, split);
    const id = spec.slice(split + 1);
    if (provider === 'ollama') {
      // Live hardware proof on Apple Silicon (`qwen3.5:9b` MLX): `think: true` with
      // `Output.object` at `temperature: 0` enters a 5+ minute 16k-token thinking loop
      // without emitting JSON, whereas `think: false` completes in ~10-28s and pairs
      // with `verdictFromCheck`'s deterministic anti-poisoning guard.
      chain.push({
        name: id,
        provider,
        model: ollama(id),
        providerOptions: { ollama: { think: false } },
      });
    } else if (provider === 'google' || provider === 'deepseek') {
      const apiKey = provider === 'google' ? env.GOOGLE_GENERATIVE_AI_API_KEY : env.DEEPSEEK_API_KEY;
      if (!apiKey) continue;
      chain.push({
        name: id,
        provider,
        model: provider === 'google' ? createGoogleGenerativeAI({ apiKey })(id) : createDeepSeek({ apiKey })(id),
        providerOptions: thinkingOptions(provider, 'low'),
        timeoutMs: HOSTED_MODEL_TIMEOUT_MS,
      });
    } else {
      throw new Error(`Unknown model provider in "${spec}" (expected ollama:, google: or deepseek:)`);
    }
  }
  return chain;
}

/**
 * The error a failed stream really hit. `streamText` hands it to `onError` and
 * then rejects its result with a bare NoOutputGeneratedError ("No output
 * generated. Check the stream for errors."), which on 2026-12-20 hid "Cannot
 * connect to API: connect ECONNREFUSED 127.0.0.1:11434" from the activity
 * failure, the worker log and the edition's failure message alike.
 */
export function streamFailure(thrown: unknown, streamed: unknown): unknown {
  return streamed !== undefined && NoOutputGeneratedError.isInstance(thrown) ? streamed : thrown;
}

export interface GeneratedObject<T> {
  object: T;
  modelName: string;
}

/**
 * One structured answer from the first model in the chain that gives a valid
 * one. Streams, heartbeats while waiting, and records every attempt in
 * `llm_calls`. Throws the last model's error when all of them fail, so Temporal
 * retries the activity. Cancellation is never turned into a fallback.
 */
export async function generateStructured<S extends z.ZodType>(options: {
  db: Db;
  chain: readonly ModelChoice[];
  schema: S;
  prompt: string;
  purpose: string;
  storyId?: number | null;
  temperature?: number;
}): Promise<GeneratedObject<z.infer<S>>> {
  const { db, chain, prompt, purpose, storyId = null, temperature } = options;
  const ctx = Context.current();
  let lastError: unknown = new Error(`No model is configured for "${purpose}"`);
  for (const choice of chain) {
    let ok = false;
    let usage: { inputTokens?: number; outputTokens?: number } = {};
    let partials = 0;
    const beat = setInterval(() => ctx.heartbeat({ partials }), HEARTBEAT_EVERY_MS);
    let release: (() => void) | undefined;
    try {
      if (isLocalChoice(choice)) release = await acquireLocalModel(ctx.cancellationSignal);
    } catch (err) {
      // Cancelled while waiting for the local model: nothing was called, so nothing is recorded.
      clearInterval(beat);
      throw err;
    }
    const started = Date.now();
    let streamed: unknown;
    try {
      const signals = [ctx.cancellationSignal];
      if (choice.timeoutMs) signals.push(AbortSignal.timeout(choice.timeoutMs));
      const result = streamText({
        model: choice.model,
        output: Output.object({ schema: options.schema }),
        prompt,
        providerOptions: choice.providerOptions,
        abortSignal: AbortSignal.any(signals),
        // A rate limit should move on to the next model, not wait it out here.
        maxRetries: 0,
        ...(temperature === undefined ? {} : { temperature }),
        // The error also rejects `result.output`, but as a bare "No output generated".
        onError: ({ error }) => {
          streamed = error;
        },
      });
      for await (const _partial of result.partialOutputStream) {
        partials++;
        ctx.heartbeat({ partials });
      }
      const object = options.schema.parse(await result.output) as z.infer<S>;
      ok = true;
      // Usage is bookkeeping: if the provider can't report it, keep the answer.
      try {
        const u = await result.usage;
        usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
      } catch {
        usage = {};
      }
      return { object, modelName: choice.name };
    } catch (err) {
      if (ctx.cancellationSignal.aborted) throw err;
      lastError = streamFailure(err, streamed);
    } finally {
      clearInterval(beat);
      release?.();
      db.insert(schema.llmCalls)
        .values({
          // The story may be gone: the edition's circuit breaker rolls its
          // stories back while a frozen call can still finish afterwards. The
          // call is then kept unattached (storyId null) instead of failing the
          // foreign key and losing a paid call's record.
          storyId:
            storyId === null
              ? null
              : sql`(select ${schema.stories.id} from ${schema.stories} where ${schema.stories.id} = ${storyId})`,
          purpose,
          model: choice.name,
          inputTokens: usage.inputTokens ?? null,
          outputTokens: usage.outputTokens ?? null,
          ms: Date.now() - started,
          ok,
          workflowId: ctx.info.workflowExecution?.workflowId ?? null,
        })
        .run();
    }
  }
  throw lastError;
}

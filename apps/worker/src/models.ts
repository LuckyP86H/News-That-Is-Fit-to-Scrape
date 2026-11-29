// The language-model seam. Activities ask for a role ('writer', 'checker',
// 'script'), not a vendor: each role is an ordered list of models from
// config/newsroom.json, tried in turn. Adding or swapping a provider changes
// this file and the config, never the activities.
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { type Db, schema } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { type LanguageModel, Output, streamText } from 'ai';
import { ollama } from 'ollama-ai-provider-v2';
import type { z } from 'zod';

type ProviderOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>;

export interface ModelChoice {
  /** Recorded in `llm_calls` and on what the model wrote. */
  name: string;
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  /** Longest one attempt may run before the next model is tried. Unset: the activity's own timeout. */
  timeoutMs?: number;
}

/** How long a hosted attempt may take before falling through to the next model. */
const HOSTED_TIMEOUT_MS = 90_000;
const HEARTBEAT_EVERY_MS = 5_000;

/**
 * Turns `provider:model` specs into model choices. A hosted spec whose key is
 * missing is left out, so a machine without the key runs on the local model.
 */
export function modelChain(specs: readonly string[], env: NodeJS.ProcessEnv = process.env): ModelChoice[] {
  const chain: ModelChoice[] = [];
  for (const spec of specs) {
    const split = spec.indexOf(':');
    const provider = spec.slice(0, split);
    const id = spec.slice(split + 1);
    if (provider === 'ollama') {
      chain.push({ name: id, model: ollama(id), providerOptions: { ollama: { think: false } } });
    } else if (provider === 'google') {
      const apiKey = env.GOOGLE_GENERATIVE_AI_API_KEY;
      if (!apiKey) continue;
      chain.push({
        name: id,
        model: createGoogleGenerativeAI({ apiKey })(id),
        providerOptions: { google: { thinkingConfig: { thinkingLevel: 'low' } } },
        timeoutMs: HOSTED_TIMEOUT_MS,
      });
    } else {
      throw new Error(`Unknown model provider in "${spec}" (expected ollama: or google:)`);
    }
  }
  return chain;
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
    const started = Date.now();
    let ok = false;
    let usage: { inputTokens?: number; outputTokens?: number } = {};
    let partials = 0;
    const beat = setInterval(() => ctx.heartbeat({ partials }), HEARTBEAT_EVERY_MS);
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
        onError: () => {}, // the error also rejects `result.output`, which is handled below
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
      lastError = err;
    } finally {
      clearInterval(beat);
      db.insert(schema.llmCalls)
        .values({
          storyId,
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

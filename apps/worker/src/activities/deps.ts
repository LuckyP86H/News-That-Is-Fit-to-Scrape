import type { PodcastLanguage } from '@newsroom/core';
import { type Db, monthSpend, type TextPrices } from '@newsroom/core/db';
import type { LanguageModel } from 'ai';
import { isLocalChoice, type ModelChoice } from '../models.ts';
import type { PodcastConfig } from '../podcast/config.ts';
import type { WakeCheckResult } from '../power.ts';
import type { DialogueVoice } from '../voice/port.ts';
import type { EditionUploader } from './publish.ts';

/** `scriptChecker` is set only when podcast scripts are checked by other models than summaries. */
export type ModelRole = 'writer' | 'checker' | 'vocabulary' | 'script' | 'scriptChecker';

const ALL_ROLES: readonly ModelRole[] = ['writer', 'checker', 'vocabulary', 'script', 'scriptChecker'];

/**
 * Which model specs each role gets (README "Model and cost settings"; proposal 2.3 tiers):
 * - Tier 1, hosted writer and checker: `NEWSROOM_HOSTED_ROLES=all`, or neither variable set.
 * - Tier 2, local writer, hosted judge: `NEWSROOM_HOSTED_ROLES=checker` (add `script,scriptChecker` for podcasts).
 * - Tier 3, local only ($0): `NEWSROOM_LOCAL_ONLY=1` alone, or `NEWSROOM_HOSTED_ROLES=none`.
 * `NEWSROOM_HOSTED_ROLES` ("all", "none", or comma-separated role names, any case)
 * selects which roles may use their configured hosted chains, overriding
 * NEWSROOM_LOCAL_ONLY. An unknown name is reported through `warn` and ignored; a
 * value with no known name is reported and then ignored as a whole, so a typo
 * never silently moves every role to the local model. `none` combined with
 * anything else is contradictory: it is reported and `none` wins, so a
 * half-edited value can never turn hosted calls on. Otherwise
 * NEWSROOM_LOCAL_ONLY=1 keeps every language model call on this machine, and
 * adding NEWSROOM_HOSTED_PODCAST=1 enables hosted podcast scripts.
 */
export function roleSpecs(
  models: Record<'writer' | 'checker' | 'vocabulary' | 'script', string[]> & { scriptChecker?: string[] },
  env: NodeJS.ProcessEnv,
  warn: (message: string) => void = console.warn,
): Partial<Record<ModelRole, string[]>> | undefined {
  const tokens = (env.NEWSROOM_HOSTED_ROLES ?? '')
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length > 0) {
    if (tokens.includes('none')) {
      if (tokens.length > 1) {
        warn(
          `NEWSROOM_HOSTED_ROLES: "none" cannot be combined with ${tokens.filter((t) => t !== 'none').join(', ')}; ` +
            'keeping every role on the local model',
        );
      }
      return undefined;
    }
    if (tokens.includes('all')) return models;
    const picked: Partial<Record<ModelRole, string[]>> = {};
    const unknown: string[] = [];
    for (const token of tokens) {
      const role = ALL_ROLES.find((r) => r.toLowerCase() === token);
      if (!role) {
        unknown.push(token);
        continue;
      }
      const list = role === 'scriptChecker' ? (models.scriptChecker ?? models.checker) : models[role];
      if (list) picked[role] = list;
    }
    if (unknown.length > 0) {
      warn(
        `NEWSROOM_HOSTED_ROLES: ignoring unknown role${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} ` +
          `(expected all, none, or ${ALL_ROLES.join(', ')})`,
      );
    }
    if (Object.keys(picked).length > 0) return picked;
  }
  if (env.NEWSROOM_LOCAL_ONLY !== '1') return models;
  if (env.NEWSROOM_HOSTED_PODCAST !== '1') return undefined;
  return { script: models.script, scriptChecker: models.scriptChecker ?? models.checker };
}

/** Everything activities touch in the outside world, injected so tests can replace it. */
export interface ActivityDeps {
  db: Db;
  /** Summarization model (Ollama in production, a mock in tests). */
  model: LanguageModel;
  modelName: string;
  /**
   * Model chains by role (config/newsroom.json in production). A role left
   * unset uses `model` alone, which is how tests supply one mock for all.
   */
  models?: Partial<Record<ModelRole, ModelChoice[]>>;
  fetch: typeof fetch;
  now: () => Date;
  /** Root for generated files: <dataDir>/editions and <dataDir>/published. */
  dataDir: string;
  /** Time zone that decides which date an edition belongs to. */
  editionTimeZone: string;
  /** Feed items older than this are ignored (some feeds return their whole archive). */
  maxItemAgeHours: number;
  /** Most items taken from one feed per fetch. */
  maxItemsPerFeed: number;
  /** Host-name resolver for the page-excerpt address check; the system resolver when absent. */
  lookupHost?: (hostname: string) => Promise<string[]>;
  /**
   * The fetch page excerpts use. Production sets the DNS-pinned fetch
   * (`pinnedPageFetch`); when absent (tests), `fetch` above is used.
   */
  pageFetch?: typeof fetch;
  /**
   * Step 12 export seam. Production leaves this unset: exportEdition then
   * builds the real S3 uploader from the secrets-file configuration.
   * Tests MUST inject a fake — otherwise a suite running on a machine
   * that has the real secrets file would PUT fixture editions into the
   * production bucket (the project's tests-never-touch-real-data rule).
   */
  exportUploader?: EditionUploader;
  /** Podcast settings; config/podcast.json when absent. */
  podcastConfig?: PodcastConfig;
  /**
   * The speech provider per language. Production leaves this unset and gets the
   * configured adapter; tests MUST inject the fake voice, so no suite ever
   * calls a real speech API.
   */
  voiceFor?: (language: PodcastLanguage) => DialogueVoice;
  /** ffmpeg's path; found through NEWSROOM_FFMPEG, PATH or Homebrew when absent. */
  ffmpegPath?: string;
  /** Sustainable-wake check seam (`checkMacWakeSustainable` in production, always awake in tests). */
  checkWake?: () => Promise<WakeCheckResult>;
  /**
   * Monthly cap on hosted text spend (config/newsroom.json `budget.monthlyTextCapUsd`),
   * counted from `llm_calls` at the configured prices. Once this calendar month (UTC)
   * reaches it, every role runs on its local models until the month ends. Unset: no cap.
   */
  textBudget?: { monthlyCapUsd: number; prices: TextPrices };
}

let warnedTextBudgetMonth = '';

/** True once this month's text spend has reached the cap; warns once per month. */
function overTextBudget(deps: ActivityDeps): boolean {
  if (!deps.textBudget) return false;
  const spend = monthSpend(deps.db, deps.now(), deps.textBudget.prices);
  if (spend.textUsd < deps.textBudget.monthlyCapUsd) return false;
  if (warnedTextBudgetMonth !== spend.month) {
    warnedTextBudgetMonth = spend.month;
    console.warn(
      `Text budget: ${spend.textUsd.toFixed(2)} USD spent in ${spend.month} reaches the ` +
        `${deps.textBudget.monthlyCapUsd} USD cap; hosted models are skipped until the month ends`,
    );
  }
  return true;
}

/**
 * The model chain for one role. A role with no usable model, whether unset or
 * emptied because its hosted models have no API key, uses the local model with
 * `think: false` (preventing `qwen3.5` MLX structured-output thinking loops).
 */
export function chainFor(deps: ActivityDeps, role: ModelRole): ModelChoice[] {
  const configured = deps.models?.[role] ?? [];
  const hosted = configured.some((c) => !isLocalChoice(c));
  const chain = hosted && overTextBudget(deps) ? configured.filter(isLocalChoice) : configured;
  if (chain.length > 0) return chain;
  return [{ name: deps.modelName, model: deps.model, providerOptions: { ollama: { think: false } } }];
}

/**
 * Startup warnings about the effective chains. A hosted checker that starts with
 * the writer's own model checks its own work (Tier 1 with one provider's key
 * missing: GOOGLE_GENERATIVE_AI_API_KEY unset leaves deepseek-flash writing and
 * checking), which defeats the cross-family gradient of proposal 2.3.
 */
export function modelChainWarnings(deps: ActivityDeps): string[] {
  const writer = chainFor(deps, 'writer')[0];
  const checker = chainFor(deps, 'checker')[0];
  if (!writer || !checker || isLocalChoice(checker) || writer.name !== checker.name) return [];
  return [
    `The checker starts with the writer's own model (${checker.name}), so summaries are not checked by an ` +
      "independent model; check both providers' API keys and NEWSROOM_HOSTED_ROLES",
  ];
}

/** One line naming each role's models in the order tried. Names only, never keys. */
export function describeModelChains(deps: ActivityDeps): string {
  return (['writer', 'checker', 'vocabulary', 'script', 'scriptChecker'] as const)
    .filter((role) => role !== 'scriptChecker' || deps.models?.scriptChecker)
    .map(
      (role) =>
        `${role}=${chainFor(deps, role)
          .map((c) => c.name)
          .join(' > ')}`,
    )
    .join('; ');
}

export const USER_AGENT = 'Mozilla/5.0 (newsroom-feed-reader; personal project)';

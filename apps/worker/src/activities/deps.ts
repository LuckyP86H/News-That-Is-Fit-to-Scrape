import type { PodcastLanguage } from '@newsroom/core';
import type { Db } from '@newsroom/core/db';
import type { LanguageModel } from 'ai';
import type { ModelChoice } from '../models.ts';
import type { PodcastConfig } from '../podcast/config.ts';
import type { DialogueVoice } from '../voice/port.ts';
import type { EditionUploader } from './publish.ts';

/** `scriptChecker` is set only when podcast scripts are checked by other models than summaries. */
export type ModelRole = 'writer' | 'checker' | 'vocabulary' | 'script' | 'scriptChecker';

/**
 * Which model specs each role gets. NEWSROOM_LOCAL_ONLY=1 keeps every language
 * model call on this machine, so no role is set and all use the local model;
 * adding NEWSROOM_HOSTED_PODCAST=1 lets only podcast scripts be written and
 * checked by the configured hosted models. Speech synthesis is not a language
 * model call and always uses the voice's provider.
 */
export function roleSpecs(
  models: Record<'writer' | 'checker' | 'vocabulary' | 'script', string[]> & { scriptChecker?: string[] },
  env: NodeJS.ProcessEnv,
): Partial<Record<ModelRole, string[]>> | undefined {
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
}

/**
 * The model chain for one role. A role with no usable model, whether unset or
 * emptied because its hosted models have no API key, uses the local model.
 */
export function chainFor(deps: ActivityDeps, role: ModelRole): ModelChoice[] {
  const chain = deps.models?.[role];
  if (chain && chain.length > 0) return chain;
  return [{ name: deps.modelName, model: deps.model, providerOptions: { ollama: { think: false } } }];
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

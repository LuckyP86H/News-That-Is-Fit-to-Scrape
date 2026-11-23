import type { Db } from '@newsroom/core/db';
import type { LanguageModel } from 'ai';

/** Everything activities touch in the outside world, injected so tests can replace it. */
export interface ActivityDeps {
  db: Db;
  /** Summarization model (Ollama in production, a mock in tests). */
  model: LanguageModel;
  modelName: string;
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
}

export const USER_AGENT = 'Mozilla/5.0 (newsroom-feed-reader; personal project)';

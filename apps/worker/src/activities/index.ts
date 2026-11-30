import { DATA_DIR, openDb } from '@newsroom/core/db';
import { ollama } from 'ollama-ai-provider-v2';
import { loadNewsroomConfig, loadSecrets } from '../config.ts';
import { modelChain } from '../models.ts';
import type { ActivityDeps } from './deps.ts';
import { editionActivities } from './editions.ts';
import { feedActivities } from './feeds.ts';
import { llmActivities } from './llm.ts';
import { pageActivities, pinnedPageFetch } from './pages.ts';
import { podcastActivities } from './podcast.ts';
import { publishActivities } from './publish.ts';
import { researchActivities } from './research.ts';
import { storyActivities } from './stories.ts';

export { type ActivityDeps, describeModelChains } from './deps.ts';

/** All newsroom activities, bound to their dependencies. */
export function createActivities(deps: ActivityDeps) {
  return {
    async echo(message: string): Promise<string> {
      return `pong: ${message}`;
    },
    ...feedActivities(deps),
    ...pageActivities(deps),
    ...storyActivities(deps),
    ...llmActivities(deps),
    ...editionActivities(deps),
    ...publishActivities(deps),
    ...podcastActivities(deps),
    ...researchActivities(deps),
  };
}
export type Activities = ReturnType<typeof createActivities>;

/** Production dependencies: the .data/ SQLite file, the local Ollama model, real fetch and clock. */
export function defaultDeps(overrides: Partial<ActivityDeps> = {}): ActivityDeps {
  const modelName = process.env.NEWSROOM_MODEL ?? 'newsroom-qwen';
  loadSecrets();
  // NEWSROOM_LOCAL_ONLY=1 keeps every model call on this machine.
  const localOnly = process.env.NEWSROOM_LOCAL_ONLY === '1';
  const { models } = loadNewsroomConfig();
  const chain = (specs: string[]) => modelChain(localOnly ? specs.filter((s) => s.startsWith('ollama:')) : specs);
  return {
    // Only open the real database when the caller didn't supply one (tests always do).
    db: overrides.db ?? openDb(),
    model: overrides.model ?? ollama(modelName),
    modelName,
    models: localOnly
      ? undefined
      : {
          writer: chain(models.writer),
          checker: chain(models.checker),
          vocabulary: chain(models.vocabulary),
          script: chain(models.script),
        },
    fetch: globalThis.fetch,
    now: () => new Date(),
    dataDir: DATA_DIR,
    editionTimeZone: process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto',
    maxItemAgeHours: 48,
    maxItemsPerFeed: 30,
    pageFetch: pinnedPageFetch(),
    ...overrides,
  };
}

import { DATA_DIR, openDb } from '@newsroom/core/db';
import { ollama } from 'ollama-ai-provider-v2';
import { loadNewsroomConfig, loadSecrets } from '../config.ts';
import { modelChain } from '../models.ts';
import { checkMacWakeSustainable } from '../power.ts';
import { type ActivityDeps, roleSpecs } from './deps.ts';
import { editionActivities } from './editions.ts';
import { feedActivities } from './feeds.ts';
import { llmActivities } from './llm.ts';
import { pageActivities, pinnedPageFetch } from './pages.ts';
import { podcastActivities } from './podcast.ts';
import { publishActivities } from './publish.ts';
import { researchActivities } from './research.ts';
import { storyActivities } from './stories.ts';

export { type ActivityDeps, describeModelChains, modelChainWarnings } from './deps.ts';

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
  const config = loadNewsroomConfig();
  const specs = roleSpecs(config.models, process.env);
  return {
    // Only open the real database when the caller didn't supply one (tests always do).
    db: overrides.db ?? openDb(),
    model: overrides.model ?? ollama(modelName),
    modelName,
    models:
      specs &&
      Object.fromEntries(Object.entries(specs).map(([role, list]) => [role, modelChain(list, process.env)] as const)),
    fetch: globalThis.fetch,
    now: () => new Date(),
    dataDir: DATA_DIR,
    editionTimeZone: process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto',
    maxItemAgeHours: 48,
    maxItemsPerFeed: 30,
    pageFetch: pinnedPageFetch(),
    checkWake: () => checkMacWakeSustainable(),
    ...(config.budget ? { textBudget: { monthlyCapUsd: config.budget.monthlyTextCapUsd, prices: config.prices } } : {}),
    ...overrides,
  };
}

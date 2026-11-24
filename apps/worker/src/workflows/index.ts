// Workflow code runs in Temporal's deterministic sandbox:
// no I/O, no Node APIs, no database. Import only @newsroom/core contracts and activity *types*.
import { PROMPT_VERSION } from '@newsroom/core';
import { proxyActivities } from '@temporalio/workflow';
import type { Activities } from '../activities/index.ts';

const { echo } = proxyActivities<Activities>({ startToCloseTimeout: '10 seconds' });

/** Step 1 placeholder: proves the worker, bundler and client are wired up. */
export async function ping(message: string): Promise<string> {
  return await echo(message);
}

// Step 4 (plan Section 4.4): three activity proxies, each with its own options.
// Approval (progress query, approve/reject updates) is Step 5 and deliberately not here.
const io = proxyActivities<
  Pick<Activities, 'listSources' | 'resolveEditionDate' | 'clusterStories' | 'renderEdition' | 'publishEdition'>
>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '1 minute',
  retry: { maximumAttempts: 3 },
});
const feeds = proxyActivities<Pick<Activities, 'fetchFeed'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '30 seconds',
  retry: {
    initialInterval: '2 seconds',
    backoffCoefficient: 2,
    maximumAttempts: 4,
    nonRetryableErrorTypes: ['FeedNotFound', 'FeedParseError'],
  },
});
const llm = proxyActivities<Pick<Activities, 'summarizeStory'>>({
  taskQueue: 'llm',
  // About 3x the per-story time measured in Step 0 (plan Section 4.4); heartbeats prove liveness meanwhile.
  startToCloseTimeout: '5 minutes',
  heartbeatTimeout: '30 seconds',
  scheduleToCloseTimeout: '60 minutes',
  retry: { maximumAttempts: 3 },
});

export interface DailyEditionInput {
  /** Edition date (YYYY-MM-DD). Defaults to today in the edition time zone. */
  editionDate?: string;
}

export interface DailyEditionResult {
  editionDate: string;
  stage: 'published';
  missingSources: string[];
  storiesTotal: number;
  storiesDone: number;
  storyCount: number;
}

/**
 * One day's edition, end to end. Partial failure is normal: a feed that fails is recorded
 * as missing, and a story whose summary keeps failing is left out — the edition still publishes.
 * Publishing is idempotent per date, so the edition is published exactly once.
 */
export async function dailyEditionWorkflow(input: DailyEditionInput = {}): Promise<DailyEditionResult> {
  const state = {
    stage: 'starting',
    missingSources: [] as string[],
    storiesDone: 0,
    storiesTotal: 0,
  };

  const editionDate = input.editionDate ?? (await io.resolveEditionDate());

  state.stage = 'fetching';
  const sources = await io.listSources();
  const fetched = await Promise.allSettled(sources.map((sourceId) => feeds.fetchFeed({ sourceId })));
  state.missingSources = sources.filter((_, i) => fetched[i]?.status === 'rejected');

  state.stage = 'clustering';
  const storyIds = await io.clusterStories({ editionDate });
  state.storiesTotal = storyIds.length;

  state.stage = 'summarizing';
  await Promise.allSettled(
    storyIds.map(async (storyId) => {
      await llm.summarizeStory({ storyId, promptVersion: PROMPT_VERSION });
      state.storiesDone++;
    }),
  );
  // A story whose summary keeps failing is left out of the edition. That isn't fatal.

  state.stage = 'rendering';
  const rendered = await io.renderEdition({ editionDate, missingSources: state.missingSources });

  state.stage = 'publishing';
  await io.publishEdition({ editionDate }); // does nothing if this date is already published
  state.stage = 'published';

  return {
    editionDate,
    stage: 'published',
    missingSources: state.missingSources,
    storiesTotal: state.storiesTotal,
    storiesDone: state.storiesDone,
    storyCount: rendered.storyCount,
  };
}

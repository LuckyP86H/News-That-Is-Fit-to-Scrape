// Which activities each task queue's worker serves. Pure (no connection, no
// I/O) so main.ts registers exactly this split and the queue-registration test
// can check every workflow proxy against it.
import type { Activities } from './activities/index.ts';
import { AUDIO_TASK_QUEUE, LLM_TASK_QUEUE, TASK_QUEUE } from './queues.ts';

export function activitiesByQueue(activities: Activities) {
  const {
    summarizeStory,
    checkSummary,
    discardSummary,
    checkHackerNewsArticle,
    checkVocabulary,
    synthesizeEpisode,
    ...newsroomActivities
  } = activities;
  return {
    // Newsroom worker: workflows plus every non-LLM activity, and discardSummary
    // (a pure SQLite delete) so a failed story never queues behind model calls.
    [TASK_QUEUE]: { ...newsroomActivities, discardSummary },
    // LLM worker: the model calls. discardSummary stays here too for histories
    // recorded before 'discard-on-newsroom-queue', which still route it to llm.
    [LLM_TASK_QUEUE]: { summarizeStory, checkSummary, discardSummary, checkHackerNewsArticle, checkVocabulary },
    // Audio worker: podcast synthesis only.
    [AUDIO_TASK_QUEUE]: { synthesizeEpisode },
  };
}

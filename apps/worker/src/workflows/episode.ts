// One language's podcast episode (design Section 5.1): write the script, check
// it (one rewrite with the problems as feedback), synthesize it, export it, and
// re-export the day's page so it gains the player. Workflow code: no I/O.
import { type PodcastLanguage, SCRIPT_ACTIVITY_TIMEOUT_MS } from '@newsroom/core';
import {
  ActivityFailure,
  ApplicationFailure,
  isCancellation,
  log,
  patched,
  proxyActivities,
} from '@temporalio/workflow';
import type { Activities } from '../activities/index.ts';

export interface EpisodeWorkflowInput {
  editionDate: string;
  language: PodcastLanguage;
  /** Write a new script even when one is already stored (a manual regeneration). */
  fresh?: boolean;
}

export interface EpisodeWorkflowResult {
  editionDate: string;
  language: PodcastLanguage;
  audioKey: string;
  durationSeconds: number;
  /** Whether the day's page was re-exported with the player; the episode stands either way. */
  pageUpdated: boolean;
}

// Hosted model calls, so they run on the newsroom queue, not the one-at-a-time
// llm queue. A script takes a few minutes; retries wait out free-tier limits.
const scripts = proxyActivities<Pick<Activities, 'writeEpisodeScript' | 'checkEpisodeScript'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: SCRIPT_ACTIVITY_TIMEOUT_MS,
  heartbeatTimeout: '1 minute',
  retry: { initialInterval: '1 minute', backoffCoefficient: 3, maximumInterval: '30 minutes', maximumAttempts: 5 },
});

const audio = proxyActivities<Pick<Activities, 'synthesizeEpisode'>>({
  taskQueue: 'audio',
  startToCloseTimeout: '2 hours',
  heartbeatTimeout: '60 seconds',
  retry: {
    initialInterval: '1 minute',
    backoffCoefficient: 2,
    maximumInterval: '30 minutes',
    maximumAttempts: 8,
    nonRetryableErrorTypes: ['TtsAuthFailed', 'TtsBudgetExceeded', 'FfmpegNotFound'],
  },
});

const publishing = proxyActivities<Pick<Activities, 'exportEpisode' | 'markEpisodeFailed' | 'exportEdition'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '5 minutes',
  retry: { initialInterval: '10 seconds', backoffCoefficient: 2, maximumInterval: '5 minutes', maximumAttempts: 6 },
});

/** The innermost message of a failure chain, with its type: what the console should show. */
function failureReason(err: unknown): string {
  let cause: unknown = err;
  while (cause instanceof ActivityFailure && cause.cause) cause = cause.cause;
  if (cause instanceof ApplicationFailure) return `${cause.type ?? 'Error'}: ${cause.message}`;
  return cause instanceof Error ? cause.message : String(cause);
}

export async function episodeWorkflow(input: EpisodeWorkflowInput): Promise<EpisodeWorkflowResult> {
  const { editionDate, language } = input;
  const episode = { editionDate, language };
  let result: Omit<EpisodeWorkflowResult, 'pageUpdated'>;
  try {
    const { scriptVersion } = await scripts.writeEpisodeScript({
      ...episode,
      ...(input.fresh ? { fresh: true } : {}),
    });
    let script = { ...episode, scriptVersion };
    let verdict = await scripts.checkEpisodeScript(script);
    // Behind patched('second-rewrite'): runs recorded with one rewrite replay
    // with one; new runs get two. The checker's findings on judgement calls
    // vary from draft to draft, so a second try is cheap and often enough.
    const rewrites = patched('second-rewrite') ? 2 : 1;
    for (let attempt = 0; attempt < rewrites && !verdict.ok; attempt++) {
      // The rewrite names the script it stored: the day's material may have changed meanwhile.
      const rewritten = await scripts.writeEpisodeScript({
        ...episode,
        feedback: verdict.problems.map((p) => `- ${p}`).join('\n'),
      });
      script = { ...episode, scriptVersion: rewritten.scriptVersion };
      verdict = await scripts.checkEpisodeScript(script);
    }
    if (!verdict.ok) {
      // No episode today: there is no lesser fallback.
      throw ApplicationFailure.nonRetryable(
        `the ${language} script for ${editionDate} failed its check ${rewrites === 1 ? 'twice' : `${rewrites + 1} times`}: ${verdict.problems.join('; ')}`,
        'ScriptCheckFailed',
      );
    }
    const rendered = await audio.synthesizeEpisode(script);
    const { audioKey } = await publishing.exportEpisode(script);
    result = { ...episode, audioKey, durationSeconds: rendered.durationSeconds };
  } catch (err) {
    if (isCancellation(err)) throw err;
    const reason = failureReason(err);
    await publishing.markEpisodeFailed({ ...episode, reason });
    // An ApplicationFailure fails the run (a plain error would retry the
    // workflow task forever), which also lets the same date be run again.
    if (err instanceof ApplicationFailure) throw err;
    throw ApplicationFailure.nonRetryable(reason, 'EpisodeFailed');
  }
  try {
    await publishing.exportEdition({ editionDate });
    return { ...result, pageUpdated: true };
  } catch (err) {
    if (isCancellation(err)) throw err;
    log.warn('The episode is published but the day page was not re-exported', { editionDate });
    return { ...result, pageUpdated: false };
  }
}

// One language's podcast episode (design Section 5.1): write the script, check
// it (one rewrite with the problems as feedback), synthesize it, export it, and
// re-export the day's page so it gains the player. Workflow code: no I/O.
import {
  type PodcastLanguage,
  parseApprovalTimeoutMs,
  SCHEDULED_START_TIME_ATTRIBUTE,
  SCRIPT_ACTIVITY_TIMEOUT_MS,
} from '@newsroom/core';
import {
  ActivityFailure,
  ApplicationFailure,
  ChildWorkflowFailure,
  executeChild,
  isCancellation,
  log,
  patched,
  proxyActivities,
  WorkflowIdReusePolicy,
  workflowInfo,
} from '@temporalio/workflow';
import type { Activities } from '../activities/index.ts';
import { waitForSustainableWake } from './wake-gate.ts';

export interface EpisodeWorkflowInput {
  /** The edition's date, or the last day of a weekly episode's week. */
  editionDate: string;
  language: PodcastLanguage;
  /** The first day of a weekly episode's week; absent for a one-day episode. */
  fromDate?: string;
  /** Started by hand: allowed in a language switched off for schedules. */
  onDemand?: boolean;
  /** Write a new script even when one is already stored (a manual regeneration). */
  fresh?: boolean;
  /** Optional wake-check poll interval override while waiting out closed-lid DarkWake (default `5 minutes`). */
  wakePollInterval?: string;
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

const wake = proxyActivities<Pick<Activities, 'checkSustainableWake'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '1 minute',
  retry: { maximumAttempts: 3 },
});

/** The innermost message of a failure chain, with its type: what the console should show. */
function failureReason(err: unknown): string {
  let cause: unknown = err;
  while ((cause instanceof ActivityFailure || cause instanceof ChildWorkflowFailure) && cause.cause)
    cause = cause.cause;
  if (cause instanceof ApplicationFailure) return `${cause.type ?? 'Error'}: ${cause.message}`;
  return cause instanceof Error ? cause.message : String(cause);
}

export async function episodeWorkflow(input: EpisodeWorkflowInput): Promise<EpisodeWorkflowResult> {
  const { editionDate, language } = input;
  const episode = {
    editionDate,
    language,
    ...(input.fromDate ? { fromDate: input.fromDate } : {}),
    ...(input.onDemand ? { onDemand: true } : {}),
  };
  let result: Omit<EpisodeWorkflowResult, 'pageUpdated'>;
  let pageDate = editionDate;
  // Wall-clock bound and failed checks as "still asleep": see wake-gate.ts.
  const waitUntilSustainableWake = async () => {
    if (!patched('episode-sustainable-wake-gate')) return;
    await waitForSustainableWake(() => wake.checkSustainableWake(), {
      pollMs: parseApprovalTimeoutMs(input.wakePollInterval ?? '5 minutes'),
      label: `Episode ${editionDate} (${language})`,
    });
  };
  try {
    await waitUntilSustainableWake();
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
    // Behind patched('cumulative-feedback'): each rewrite gets every finding so
    // far, not only the latest. 2026-12-02: the third Nov 27 zh draft brought
    // back a sentence the first check had rejected, because the second rewrite
    // never saw it.
    const cumulative = patched('cumulative-feedback');
    const rejected: string[] = [];
    for (let attempt = 0; attempt < rewrites && !verdict.ok; attempt++) {
      const earlier = cumulative ? rejected.filter((p) => !verdict.problems.includes(p)) : [];
      rejected.push(...verdict.problems.filter((p) => !rejected.includes(p)));
      const feedback = [
        ...verdict.problems.map((p) => `- ${p}`),
        ...(earlier.length > 0
          ? ['', 'Rejected in an earlier draft too; do not bring any of these back:', ...earlier.map((p) => `- ${p}`)]
          : []),
      ].join('\n');
      // The rewrite names the script it stored: the day's material may have changed meanwhile.
      const rewritten = await scripts.writeEpisodeScript({ ...episode, feedback });
      script = { ...episode, scriptVersion: rewritten.scriptVersion };
      verdict = await scripts.checkEpisodeScript(script);
    }
    if (!verdict.ok) {
      // No episode today: there is no lesser fallback.
      throw ApplicationFailure.nonRetryable(
        `the ${language} script for ${input.fromDate ? `the week ${input.fromDate} to ` : ''}${editionDate} failed its check ${rewrites === 1 ? 'twice' : `${rewrites + 1} times`}: ${verdict.problems.join('; ')}`,
        'ScriptCheckFailed',
      );
    }
    await waitUntilSustainableWake();
    const rendered = await audio.synthesizeEpisode(script);
    const exported = await publishing.exportEpisode(script);
    pageDate = exported.pageDate ?? editionDate;
    result = { ...episode, audioKey: exported.audioKey, durationSeconds: rendered.durationSeconds };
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
    await publishing.exportEdition({ editionDate: pageDate });
    return { ...result, pageUpdated: true };
  } catch (err) {
    if (isCancellation(err)) throw err;
    log.warn('The episode is published but the day page was not re-exported', { editionDate: pageDate });
    return { ...result, pageUpdated: false };
  }
}

/** Days in a weekly episode's week, the last day included. */
export const WEEK_DAYS = 7;

/** The schedule's time zone: the week ends on the local date the run starts. */
export const WEEKLY_TIME_ZONE = 'America/Toronto';

export interface WeeklyEpisodeInput {
  languages: PodcastLanguage[];
  /** The week's last day; defaults to today in WEEKLY_TIME_ZONE (the schedule passes none). */
  toDate?: string;
}

/** `date` moved by `days`, as YYYY-MM-DD. Pure, so safe in workflow code. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The local date in `timeZone` at `at`. Workflow time is deterministic, so this is too. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/**
 * The weekly show (plan Next 3): one episode per language from the week's
 * published editions, the 7 days ending today. Each language runs as the
 * one-episode workflow under `episode-week-<to>-<lang>`, so a week is made
 * once and `pnpm podcast:make --week` can remake it. A language that fails
 * does not stop the others.
 */
export async function weeklyEpisodeWorkflow(input: WeeklyEpisodeInput): Promise<{
  toDate: string;
  made: PodcastLanguage[];
  failed: { language: PodcastLanguage; reason: string }[];
  /** Languages another run had already made (or is making) under the same ID: refused, not bought again. */
  madeElsewhere?: PodcastLanguage[];
}> {
  // A schedule-started run dates its week from its scheduled time, so a run
  // caught up after the Mac slept still makes the week it was due for.
  const scheduled = workflowInfo().searchAttributes[SCHEDULED_START_TIME_ATTRIBUTE]?.[0];
  const startedAt = scheduled instanceof Date ? scheduled : new Date();
  const toDate = input.toDate ?? localDate(startedAt, WEEKLY_TIME_ZONE);
  const fromDate = addDays(toDate, -(WEEK_DAYS - 1));
  const outcomes = await Promise.all(
    input.languages.map(async (language) => {
      try {
        await executeChild(episodeWorkflow, {
          workflowId: weeklyEpisodeId(toDate, language),
          args: [{ editionDate: toDate, fromDate, language }],
          workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
        });
        return { language, status: 'made' as const };
      } catch (err) {
        if (isCancellation(err)) throw err;
        // ALLOW_DUPLICATE_FAILED_ONLY refuses an ID whose run completed (or is
        // still running): the week's episode in this language was made by an
        // earlier run or by hand (`pnpm podcast:make --week`). Not bought
        // again, and not this run's failure. Matched by name: @temporalio/workflow
        // 1.26 does not re-export the class (it lives in @temporalio/common).
        if (err instanceof Error && err.name === 'WorkflowExecutionAlreadyStartedError') {
          return { language, status: 'elsewhere' as const };
        }
        return { language, status: 'failed' as const, reason: failureReason(err) };
      }
    }),
  );
  const made = outcomes.flatMap((o) => (o.status === 'made' ? [o.language] : []));
  const madeElsewhere = outcomes.flatMap((o) => (o.status === 'elsewhere' ? [o.language] : []));
  const failed = outcomes.flatMap((o) => (o.status === 'failed' ? [{ language: o.language, reason: o.reason }] : []));
  if (patched('weekly-fail-when-none-made') && failed.length > 0 && made.length + madeElsewhere.length === 0) {
    throw ApplicationFailure.nonRetryable(
      `Weekly episode ${fromDate} to ${toDate} failed for all languages: ${failed.map((f) => `${f.language} (${f.reason})`).join('; ')}`,
      'WeeklyEpisodeFailed',
    );
  }
  return { toDate, made, failed, ...(madeElsewhere.length > 0 ? { madeElsewhere } : {}) };
}

/** The one-episode workflow ID of a weekly episode. */
export const weeklyEpisodeId = (toDate: string, language: PodcastLanguage): string =>
  `episode-week-${toDate}-${language}`;

// What Temporal knows about one date's edition and episode runs and about the
// daily schedule, for `edition:report`, `pnpm status` and the morning check.
// Read-only: it describes, lists, queries and reads results; it never starts
// or signals anything. The console keeps its own copy of findEditionRun
// (apps/console/lib/temporal.ts), since it must not import worker code.
import {
  DAILY_EDITION_SCHEDULE_ID,
  type DailyEditionResult,
  type EditionDate,
  type EditionProgress,
  type EditionRetry,
  editionDateForInstant,
  editionWorkflowId,
  isAttemptPending,
  type PodcastLanguage,
  progressQuery,
  SCHEDULED_BY_ID_ATTRIBUTE,
  SCHEDULED_START_TIME_ATTRIBUTE,
} from '@newsroom/core';
import type { EditionRunFacts, EpisodeRunFacts, RunLookup, RunSource, ScheduleFacts } from '@newsroom/core/db';
import { type Client, ScheduleNotFoundError, type WorkflowHandle, WorkflowNotFoundError } from '@temporalio/client';

/** How long a running edition's worker gets to answer the progress query. */
const PROGRESS_QUERY_TIMEOUT_MS = 10_000;

export function errorMessage(err: unknown): string {
  // Mirrors the console's errorMessage (apps/console/lib/temporal.ts): walk
  // the cause chain to the deepest message, which is the one that says why.
  let message = err instanceof Error ? err.message : String(err);
  let cur: unknown = err;
  while (cur instanceof Error) {
    message = cur.message;
    cur = cur.cause;
  }
  return message;
}

export interface EditionRun {
  handle: WorkflowHandle;
  source: RunSource;
  workflowId: string;
}

/** The first scheduled-start value of a search-attribute set, as a Date (undefined when absent/unparseable). */
function scheduledStartOf(searchAttributes: Record<string, unknown>): Date | undefined {
  const raw = searchAttributes[SCHEDULED_START_TIME_ATTRIBUTE];
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (first instanceof Date) return first;
  if (typeof first === 'string' && first !== '') {
    const parsed = new Date(first);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return undefined;
}

/**
 * Finds the workflow run that owns one edition date, across both ID spaces —
 * mirrored from the console's findEditionRun (apps/console/lib/temporal.ts).
 * Manual runs carry the `edition-<date>` ID and win when present;
 * schedule-started runs are found through the visibility index by their
 * `TemporalScheduledById` / `TemporalScheduledStartTime` search attributes,
 * preferring a running run, then the latest start. Temporal forgets a run
 * once its namespace retention has passed after the run closed.
 */
export async function findEditionRun(
  client: Client,
  editionDate: EditionDate,
  timeZone: string,
  fallbackScheduledWorkflowId?: string,
): Promise<EditionRun | undefined> {
  const manualId = editionWorkflowId(editionDate);
  const manual = client.workflow.getHandle(manualId);
  try {
    await manual.describe();
    return { handle: manual, source: 'manual', workflowId: manualId };
  } catch (err) {
    if (!(err instanceof WorkflowNotFoundError)) throw err;
  }

  const query = `WorkflowType = 'dailyEditionWorkflow' AND ${SCHEDULED_BY_ID_ATTRIBUTE} = '${DAILY_EDITION_SCHEDULE_ID}'`;
  let best: { workflowId: string; running: boolean; startTime: Date } | undefined;
  for await (const info of client.workflow.list({ query })) {
    const scheduledStart = scheduledStartOf(info.searchAttributes);
    if (!scheduledStart || editionDateForInstant(scheduledStart, timeZone) !== editionDate) continue;
    const candidate = {
      workflowId: info.workflowId,
      running: info.status.name === 'RUNNING',
      startTime: info.startTime,
    };
    if (
      !best ||
      (candidate.running && !best.running) ||
      (candidate.running === best.running && candidate.startTime > best.startTime)
    ) {
      best = candidate;
    }
  }
  if (best) {
    return { handle: client.workflow.getHandle(best.workflowId), source: 'scheduled', workflowId: best.workflowId };
  }
  if (fallbackScheduledWorkflowId) {
    const scheduled = client.workflow.getHandle(fallbackScheduledWorkflowId);
    try {
      await scheduled.describe();
      return { handle: scheduled, source: 'scheduled', workflowId: fallbackScheduledWorkflowId };
    } catch (err) {
      if (!(err instanceof WorkflowNotFoundError)) throw err;
    }
  }
  return undefined;
}

/** Why a closed run did not complete: its failure's deepest message, if Temporal still has it. */
async function endedMessage(handle: WorkflowHandle): Promise<string | undefined> {
  try {
    await handle.result();
  } catch (err) {
    return errorMessage(err);
  }
  return undefined;
}

/**
 * What a run waiting out a workflow retry's backoff can say about itself: the
 * attempt number and the last attempt's failure, from its start event (the
 * history of an attempt that has not started is that one event). Best effort:
 * a history Temporal will not serve leaves only `at`.
 */
async function retryFacts(handle: WorkflowHandle, at: Date | undefined): Promise<EditionRetry> {
  const retry: EditionRetry = at ? { at: at.toISOString() } : {};
  try {
    const history = await handle.fetchHistory();
    const started = history.events?.[0]?.workflowExecutionStartedEventAttributes;
    if (started?.attempt) retry.attempt = started.attempt;
    let failure = started?.continuedFailure;
    let message: string | undefined;
    for (let depth = 0; failure && depth < 10; depth++, failure = failure.cause) {
      if (failure.message) message = failure.message;
    }
    if (message) retry.message = message;
  } catch {
    // The time alone still says the run is not stuck.
  }
  return retry;
}

/**
 * One date's edition run as Temporal knows it now: live progress while it runs
 * (absent when no worker answers within ten seconds), the next attempt's time
 * while a workflow retry waits out its backoff (Temporal reports that attempt
 * RUNNING already, but no worker can answer it yet: seen on 2026-12-20, when
 * `pnpm status` called the backoff a stuck run), its result once completed,
 * or its close status and failure message otherwise. Undefined when Temporal
 * holds no run for the date.
 */
export async function describeEditionRun(
  client: Client,
  editionDate: EditionDate,
  timeZone: string,
  fallbackScheduledWorkflowId?: string,
  now: () => number = Date.now,
): Promise<EditionRunFacts | undefined> {
  const run = await findEditionRun(client, editionDate, timeZone, fallbackScheduledWorkflowId);
  if (!run) return undefined;
  const base = { workflowId: run.workflowId, source: run.source };
  const description = await run.handle.describe();
  if (description.status.name === 'RUNNING') {
    const startsAt = description.executionTime;
    if (startsAt && startsAt.getTime() > now()) {
      return { ...base, state: 'running', retry: await retryFacts(run.handle, startsAt) };
    }
    let progress: EditionProgress | undefined;
    try {
      progress = await client.withDeadline(now() + PROGRESS_QUERY_TIMEOUT_MS, () => run.handle.query(progressQuery));
    } catch (err) {
      if (isAttemptPending(err)) return { ...base, state: 'running', retry: await retryFacts(run.handle, undefined) };
      // Otherwise a query needs a worker; without one the run is stuck, which is what the report says.
    }
    return { ...base, state: 'running', ...(progress ? { progress } : {}) };
  }
  if (description.status.name === 'COMPLETED') {
    return { ...base, state: 'completed', result: (await run.handle.result()) as DailyEditionResult };
  }
  const message = await endedMessage(run.handle);
  return { ...base, state: 'ended', status: description.status.name, ...(message ? { message } : {}) };
}

/** One episode workflow as Temporal knows it now; undefined when it has none. */
async function describeEpisodeWorkflow(client: Client, workflowId: string): Promise<EpisodeRunFacts | undefined> {
  const handle = client.workflow.getHandle(workflowId);
  let status: string;
  try {
    status = (await handle.describe()).status.name;
  } catch (err) {
    if (err instanceof WorkflowNotFoundError) return undefined;
    throw err;
  }
  if (status === 'RUNNING') return { state: 'running' };
  if (status === 'COMPLETED') return { state: 'completed' };
  const message = await endedMessage(handle);
  return { state: 'ended', status, ...(message ? { message } : {}) };
}

/**
 * One language's episode run for a date, as Temporal knows it now. A weekly
 * episode is stored under its week's last day, so a date has two possible
 * runs: the one-day episode (`episode-<date>-<lang>`, which the daily
 * workflow, podcast:make and podcast:backfill use) and the week ending that
 * day (`episode-week-<date>-<lang>`). A running one wins, then the one-day one.
 */
async function describeEpisodeRun(
  client: Client,
  editionDate: EditionDate,
  language: PodcastLanguage,
): Promise<EpisodeRunFacts | undefined> {
  const [day, week] = await Promise.all([
    describeEpisodeWorkflow(client, `episode-${editionDate}-${language}`),
    describeEpisodeWorkflow(client, `episode-week-${editionDate}-${language}`),
  ]);
  if (week?.state === 'running' && day?.state !== 'running') return week;
  return day ?? week;
}

/** The daily edition schedule as Temporal describes it now; undefined when there is none. */
async function describeSchedule(client: Client): Promise<ScheduleFacts | undefined> {
  try {
    const { state, info } = await client.schedule.getHandle(DAILY_EDITION_SCHEDULE_ID).describe();
    return {
      paused: state.paused,
      ...(state.note ? { note: state.note } : {}),
      createdAt: info.createdAt,
      recentActions: info.recentActions.map((a) => ({
        scheduledAt: a.scheduledAt,
        takenAt: a.takenAt,
        workflowId: a.action.workflow.workflowId,
      })),
      nextActionTimes: info.nextActionTimes,
      missedCatchupWindow: info.numActionsMissedCatchupWindow,
      skippedOverlap: info.numActionsSkippedOverlap,
    };
  } catch (err) {
    if (err instanceof ScheduleNotFoundError) return undefined;
    throw err;
  }
}

/** The Temporal side of `dailyStatus` (@newsroom/core/db), read through one client. */
export function temporalRunLookup(client: Client, timeZone: string): RunLookup {
  return {
    editionRun: (date, fallbackScheduledWorkflowId) =>
      describeEditionRun(client, date, timeZone, fallbackScheduledWorkflowId),
    episodeRun: (date, language) => describeEpisodeRun(client, date, language),
    schedule: () => describeSchedule(client),
  };
}

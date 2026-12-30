// Temporal client for the console (server-side only).
// The client is created once per server process and shared by every page and
// server action, following Temporal's nextjs-ecommerce-oneclick sample: the
// connection comes from the environment profile (loadClientConnectConfig),
// so TEMPORAL_PROFILE=local|cloud picks the server with no code change.
import {
  approveUpdate,
  DAILY_EDITION_SCHEDULE_ID,
  type DailyEditionResult,
  DEFAULT_APPROVAL_TIMEOUT,
  type DeepDiveProgress,
  deepDiveQuery,
  type EditionDate,
  type EditionProgress,
  type EditionRetry,
  editionDateForInstant,
  editionWorkflowId,
  NEWSROOM_TASK_QUEUE,
  parseEditionDate,
  progressQuery,
  rejectUpdate,
  retryText,
  SCHEDULED_BY_ID_ATTRIBUTE,
  SCHEDULED_START_TIME_ATTRIBUTE,
} from '@newsroom/core';
import {
  Client,
  Connection,
  type WorkflowHandle,
  WorkflowIdReusePolicy,
  WorkflowNotFoundError,
} from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { editionTimeZone, getEditionRow, stillDroppedStories } from './editions';
import {
  type EditionRunSource,
  isAttemptPending,
  normalizeDailyEditionResult,
  normalizeEditionProgress,
  PROGRESS_QUERY_TIMEOUT_MS,
  type ProgressState,
} from './progress';
import { scheduledRunFromSchedule } from './scheduled-run';

let clientPromise: Promise<Client> | undefined;

/** The one Temporal client for this server process. */
export function temporalClient(): Promise<Client> {
  clientPromise ??= (async () => {
    const config = loadClientConnectConfig();
    const connection = await Connection.connect(config.connectionOptions);
    return new Client({ connection, namespace: config.namespace ?? 'default' });
  })().catch((err) => {
    // Don't cache a failed connection for the life of the process: the next
    // call retries, so starting the dev server after the console still works.
    clientPromise = undefined;
    throw err;
  });
  return clientPromise;
}

export { canRunNow, type EditionRunSource, type ProgressState } from './progress';

function errorMessage(err: unknown): string {
  // A refused update reaches the client as a generic 'Workflow Update failed'
  // whose cause is the validator's own error — surface that message verbatim,
  // it is the one that tells the user *why* (verified against SDK 1.26).
  let message = err instanceof Error ? err.message : String(err);
  let cur: unknown = err;
  while (cur instanceof Error) {
    message = cur.message;
    cur = cur.cause;
  }
  return message;
}

/** The edition's time zone — the same rule `todayEditionDate`, `pnpm status` and `edition:report` use. */
const EDITION_TIME_ZONE = editionTimeZone();

interface EditionRun {
  handle: WorkflowHandle;
  source: EditionRunSource;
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
 * Finds the workflow run that owns one edition date, across both ID spaces
 * (PR #17 review fix). Manual runs (console "Run now", the CLI) carry the
 * `edition-<date>` ID and win when present, unless they are closed while a
 * scheduled run for the date is still running. Schedule-started runs carry
 * server-generated schedule-prefixed IDs, so they are found through the
 * visibility index instead: every run the daily schedule started carries
 * `TemporalScheduledById = 'daily-edition'`, and the one whose
 * `TemporalScheduledStartTime` falls on this date in the edition time zone
 * is this date's run — the same slot rule the workflow itself dates by, so
 * catch-up and backfill runs resolve to their slot's date, not the day
 * they happened to execute. A running scheduled run beats a finished one;
 * among finished ones the latest start wins. When the search finds none, the
 * schedule's own latest firing for the date is described by ID (Visibility
 * lags a run the schedule has just started). Returns undefined when no run
 * of either origin exists for the date.
 */
async function findEditionRun(client: Client, editionDate: EditionDate): Promise<EditionRun | undefined> {
  const manualId = editionWorkflowId(editionDate);
  const manual = client.workflow.getHandle(manualId);
  let manualRun: EditionRun | undefined;
  try {
    const { status } = await manual.describe();
    manualRun = { handle: manual, source: 'manual', workflowId: manualId };
    if (status.name === 'RUNNING') return manualRun;
  } catch (err) {
    if (!(err instanceof WorkflowNotFoundError)) throw err;
  }

  const query = `WorkflowType = 'dailyEditionWorkflow' AND ${SCHEDULED_BY_ID_ATTRIBUTE} = '${DAILY_EDITION_SCHEDULE_ID}'`;
  let best: { workflowId: string; running: boolean; startTime: Date } | undefined;
  for await (const info of client.workflow.list({ query })) {
    const scheduledStart = scheduledStartOf(info.searchAttributes);
    if (!scheduledStart || editionDateForInstant(scheduledStart, EDITION_TIME_ZONE) !== editionDate) continue;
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
  // A closed manual run still wins over a closed scheduled one, but never over
  // a RUNNING scheduled run: a failed "Run now" must not hide the run that is
  // producing the date, or the panel would offer a second, concurrent run
  // (and the circuit breaker's rollback is per date).
  if (best && (best.running || !manualRun)) {
    return { handle: client.workflow.getHandle(best.workflowId), source: 'scheduled', workflowId: best.workflowId };
  }
  if (!best) {
    // Visibility may not have indexed a run the schedule has just started (a
    // catch-up right after wake): that run is producing the date, so it also
    // wins over a closed manual run.
    const workflowId = await scheduledRunFromSchedule(client, editionDate, EDITION_TIME_ZONE);
    if (workflowId) return { handle: client.workflow.getHandle(workflowId), source: 'scheduled', workflowId };
  }
  return manualRun;
}

/** One line of untrusted text, cut to `max` characters (as `clip` in apps/worker/src/status-format.ts). */
export function clipLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The longest last-failure message the retry line carries, as in `edition:report`. */
const RETRY_MESSAGE_MAX = 200;

/** The part of a workflow history `retryFacts` reads: the run's start event. */
interface StartEventHistory {
  events?: Array<{
    workflowExecutionStartedEventAttributes?: {
      attempt?: number | null;
      continuedFailure?: StartFailure | null;
    } | null;
  }> | null;
}
interface StartFailure {
  message?: string | null;
  cause?: StartFailure | null;
}

/**
 * What a run waiting out a workflow retry's backoff can say about itself: the
 * attempt number and the last attempt's deepest failure message, from its
 * start event. Mirrors `retryFacts` in apps/worker/src/edition-runs.ts (the
 * console never imports worker code), so the panel names the attempt and the
 * failure the CLIs name (row 11 of docs/recurring-errors.md). Best effort: a
 * history Temporal will not serve, or a handle without one, leaves only `at`.
 */
export async function retryFacts(
  handle: { fetchHistory?(): Promise<StartEventHistory> },
  at: string | undefined,
  timeoutMs = PROGRESS_QUERY_TIMEOUT_MS,
): Promise<EditionRetry> {
  const retry: EditionRetry = at ? { at } : {};
  try {
    // Best effort means bounded: a history fetch that never settles must not
    // stall the poll loop (or queue Approve behind it), so race a deadline.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const history = await Promise.race([
      handle.fetchHistory?.(),
      new Promise<undefined>((resolve) => {
        deadline = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]).finally(() => clearTimeout(deadline));
    const started = history?.events?.[0]?.workflowExecutionStartedEventAttributes;
    if (started?.attempt) retry.attempt = started.attempt;
    let failure = started?.continuedFailure;
    let message: string | undefined;
    for (let depth = 0; failure && depth < 10; depth++, failure = failure.cause) {
      if (failure.message) message = failure.message;
    }
    if (message) retry.message = clipLine(message, RETRY_MESSAGE_MAX);
  } catch {
    // The time alone still says the run is not stuck.
  }
  return retry;
}

/**
 * The progress of a RUNNING run, without ever blocking the page: the query
 * gets a deadline, and a workflow retry's pending attempt (RUNNING, but no
 * workflow task until its backoff ends) reads as 'retrying', not as an
 * unreachable Temporal (PR #67 review). The retry line is @newsroom/core's
 * `retryText` in the edition time zone over the same facts the CLIs read
 * (`retryFacts`), so it says what `pnpm status` and `edition:report` say
 * (2026-12-20: the panel showed the time in UTC, without the attempt). Any
 * other query failure — Temporal has just described the run, so it is
 * reachable — means no worker answered, the rule the CLIs use
 * (apps/worker/src/edition-runs.ts, describeEditionRun).
 */
export async function runningProgress(
  client: Pick<Client, 'withDeadline'>,
  run: {
    handle: { query(def: typeof progressQuery): Promise<EditionProgress>; fetchHistory?(): Promise<StartEventHistory> };
    source: EditionRunSource;
  },
  description: { executionTime?: Date },
  now = Date.now(),
  timeZone = EDITION_TIME_ZONE,
): Promise<ProgressState> {
  const startsAt = description.executionTime;
  if (startsAt && startsAt.getTime() > now) {
    const at = startsAt.toISOString();
    const retry = await retryFacts(run.handle, at);
    return { kind: 'retrying', source: run.source, startsAt: at, text: retryText(retry, timeZone) };
  }
  try {
    const progress = await client.withDeadline(now + PROGRESS_QUERY_TIMEOUT_MS, () => run.handle.query(progressQuery));
    const normalized = normalizeEditionProgress(progress);
    return {
      kind: 'running',
      progress: { ...normalized, droppedStories: stillDroppedStories(normalized.droppedStories) },
      source: run.source,
    };
  } catch (err) {
    if (isAttemptPending(err)) {
      return {
        kind: 'retrying',
        source: run.source,
        text: retryText(await retryFacts(run.handle, undefined), timeZone),
      };
    }
    return { kind: 'no-worker', source: run.source, error: errorMessage(err) };
  }
}

/**
 * Current state of one date's edition: live progress from progressQuery while the
 * workflow runs (manual or schedule-started); its result once finished;
 * otherwise the SQLite edition status (or nothing, if that date has no edition yet).
 */
export async function getProgress(date: string): Promise<ProgressState> {
  let editionDate: EditionDate;
  try {
    editionDate = parseEditionDate(date);
  } catch (err) {
    return { kind: 'unreachable', error: errorMessage(err) };
  }
  let client: Client;
  try {
    client = await temporalClient();
  } catch (err) {
    return { kind: 'unreachable', error: `Cannot connect to Temporal: ${errorMessage(err)}` };
  }
  let run: EditionRun | undefined;
  try {
    run = await findEditionRun(client, editionDate);
  } catch (err) {
    return { kind: 'unreachable', error: errorMessage(err) };
  }
  if (!run) {
    const row = getEditionRow(date);
    return { kind: 'not-running', editionStatus: row?.status };
  }
  try {
    const description = await run.handle.describe();
    if (description.status.name === 'RUNNING') return await runningProgress(client, run, description);
    if (description.status.name === 'COMPLETED') {
      const normalized = normalizeDailyEditionResult((await run.handle.result()) as DailyEditionResult);
      const result = { ...normalized, droppedStories: stillDroppedStories(normalized.droppedStories) };
      return { kind: 'finished', result, source: run.source };
    }
    const row = getEditionRow(date);
    let failureMessage = `Workflow ${description.status.name.toLowerCase()}`;
    try {
      // The run describe() just saw, not the latest one: an unpinned handle
      // follows the chain, and would wait out a run started since.
      await client.workflow.getHandle(run.workflowId, description.runId, { followRuns: false }).result();
    } catch (inner) {
      failureMessage = errorMessage(inner);
    }
    return {
      kind: 'failed',
      status: description.status.name,
      error: failureMessage,
      source: run.source,
      ...(row?.status ? { editionStatus: row.status } : {}),
    };
  } catch (err) {
    if (err instanceof WorkflowNotFoundError) {
      const row = getEditionRow(date);
      return { kind: 'not-running', editionStatus: row?.status };
    }
    return { kind: 'unreachable', error: errorMessage(err) };
  }
}

export interface ActionOutcome {
  ok: boolean;
  message: string;
}

/**
 * Starts today's edition with approval required (the console's "Run now").
 * Refused when the date already has a workflow run of either origin or a
 * stored edition row: starting anyway would duplicate a run the schedule
 * already produced or is producing (PR #17 review fix). The panel hides the
 * button in those states; this check is the server-side backstop for stale
 * pages and races, so the trap is closed even if the click happens.
 */
export async function startEdition(date: string): Promise<ActionOutcome> {
  try {
    const editionDate = parseEditionDate(date);
    const client = await temporalClient();
    const existing = await findEditionRun(client, editionDate);
    let closedRun = false;
    if (existing) {
      const statusName = (await existing.handle.describe()).status.name;
      if (statusName === 'RUNNING' || statusName === 'COMPLETED') {
        return {
          ok: false,
          message: `Edition ${date} already has a ${existing.source} run (${existing.workflowId}, ${statusName.toLowerCase()}); "Run now" is only for a date with no active or completed run.`,
        };
      }
      closedRun = true;
    }
    const row = getEditionRow(date);
    // A draft left by a run that closed without completing is not being
    // produced by anything: re-running re-renders it (see canRunNow).
    if (row && !(row.status === 'draft' && closedRun)) {
      return {
        ok: false,
        message: `Edition ${date} already exists with stored status "${row.status}"; "Run now" is only for a date with no stored edition.`,
      };
    }
    await client.workflow.start('dailyEditionWorkflow', {
      taskQueue: NEWSROOM_TASK_QUEUE,
      workflowId: editionWorkflowId(editionDate),
      workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
      args: [{ editionDate, approval: 'required', approvalTimeout: DEFAULT_APPROVAL_TIMEOUT }],
    });
    return { ok: true, message: `Edition ${date} started; it will wait for approval before publishing.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

/** Sends the approve update to the date's actual run (manual or scheduled); a validator refusal comes back as the message, verbatim. */
export async function approveEdition(date: string): Promise<ActionOutcome> {
  try {
    const client = await temporalClient();
    const run = await findEditionRun(client, parseEditionDate(date));
    if (!run) return { ok: false, message: `No workflow run found for edition ${date}; nothing to approve.` };
    await run.handle.executeUpdate(approveUpdate);
    return { ok: true, message: `Approved ${date}; publishing now.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

/** The deep-dive workflow's ID for one story (Step 10): one dive per story at a time. */
export function deepDiveWorkflowId(storyId: number): string {
  return `deep-dive-${storyId}`;
}

export type DeepDiveState =
  | { kind: 'none' }
  | { kind: 'running'; progress: DeepDiveProgress }
  | { kind: 'done'; progress: DeepDiveProgress }
  | { kind: 'unreachable'; error: string };

/**
 * Starts a deep dive for one story (Step 10). The workflow type is named by
 * string, as `startEdition` does for the edition workflow — the console must
 * not import worker code. Re-clicking while a dive runs is refused by
 * Temporal's workflow-ID rule and reported, not treated as an error worth
 * hiding; after a dive has finished, clicking again starts a fresh run
 * (the default reuse policy allows a closed workflow's ID) and the new
 * briefing replaces the stored one when it completes.
 */
export async function startDeepDive(storyId: number): Promise<ActionOutcome> {
  try {
    const client = await temporalClient();
    await client.workflow.start('deepDiveWorkflow', {
      taskQueue: NEWSROOM_TASK_QUEUE,
      workflowId: deepDiveWorkflowId(storyId),
      args: [{ storyId }],
    });
    return { ok: true, message: `Deep dive started for story ${storyId}; progress appears below.` };
  } catch (err) {
    const message = errorMessage(err);
    if (/already started|WorkflowExecutionAlreadyStarted/i.test(message)) {
      return { ok: false, message: `A deep dive for story ${storyId} already exists; its state is shown below.` };
    }
    return { ok: false, message };
  }
}

/** Current deep-dive state for one story: live progress by query, or the result once finished. */
export async function getDeepDive(storyId: number): Promise<DeepDiveState> {
  let client: Client;
  try {
    client = await temporalClient();
  } catch (err) {
    return { kind: 'unreachable', error: `Cannot connect to Temporal: ${errorMessage(err)}` };
  }
  const handle = client.workflow.getHandle(deepDiveWorkflowId(storyId));
  try {
    const description = await handle.describe();
    if (description.status.name === 'RUNNING') {
      return { kind: 'running', progress: await handle.query(deepDiveQuery) };
    }
    const result = (await handle.result()) as DeepDiveProgress;
    return { kind: 'done', progress: result };
  } catch (err) {
    if (err instanceof WorkflowNotFoundError) return { kind: 'none' };
    return { kind: 'unreachable', error: errorMessage(err) };
  }
}

/** Sends the reject update to the date's actual run (manual or scheduled); a validator refusal comes back as the message, verbatim. */
export async function rejectEdition(date: string): Promise<ActionOutcome> {
  try {
    const client = await temporalClient();
    const run = await findEditionRun(client, parseEditionDate(date));
    if (!run) return { ok: false, message: `No workflow run found for edition ${date}; nothing to reject.` };
    await run.handle.executeUpdate(rejectUpdate, { args: ['Rejected from the console'] });
    return { ok: true, message: `Rejected ${date}; it will not be published.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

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
  editionDateForInstant,
  editionWorkflowId,
  NEWSROOM_TASK_QUEUE,
  parseEditionDate,
  progressQuery,
  rejectUpdate,
  SCHEDULED_BY_ID_ATTRIBUTE,
  SCHEDULED_START_TIME_ATTRIBUTE,
} from '@newsroom/core';
import { Client, Connection, type WorkflowHandle, WorkflowNotFoundError } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { getEditionRow } from './editions';
import {
  type EditionRunSource,
  normalizeDailyEditionResult,
  normalizeEditionProgress,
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

/** The edition's time zone — the same rule `todayEditionDate` and the worker's resolveEditionDate use. */
const EDITION_TIME_ZONE = process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto';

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
 * `edition-<date>` ID and win when present. Schedule-started runs carry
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
  // Visibility may not have indexed a run the schedule has just started (a catch-up right after wake).
  const workflowId = best?.workflowId ?? (await scheduledRunFromSchedule(client, editionDate, EDITION_TIME_ZONE));
  if (!workflowId) return undefined;
  return { handle: client.workflow.getHandle(workflowId), source: 'scheduled', workflowId };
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
    if (description.status.name === 'RUNNING') {
      // Normalize at this entry point (fix round, Fix 1): a run executed
      // by pre-PR code returns a progress payload with no `droppedStories`
      // key, which the panel reads unguarded — default it to [] here so
      // both payload paths are safe.
      const progress = normalizeEditionProgress(await run.handle.query(progressQuery));
      return { kind: 'running', progress, source: run.source };
    }
    const result = normalizeDailyEditionResult((await run.handle.result()) as DailyEditionResult);
    return { kind: 'finished', result, source: run.source };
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
    if (existing) {
      const status = (await existing.handle.describe()).status.name.toLowerCase();
      return {
        ok: false,
        message: `Edition ${date} already has a ${existing.source} run (${existing.workflowId}, ${status}); "Run now" is only for a date with no run yet.`,
      };
    }
    const row = getEditionRow(date);
    if (row) {
      return {
        ok: false,
        message: `Edition ${date} already exists with stored status "${row.status}"; "Run now" is only for a date with no run yet.`,
      };
    }
    await client.workflow.start('dailyEditionWorkflow', {
      taskQueue: NEWSROOM_TASK_QUEUE,
      workflowId: editionWorkflowId(editionDate),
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

// Temporal client for the console (server-side only).
// The client is created once per server process and shared by every page and
// server action, following Temporal's nextjs-ecommerce-oneclick sample: the
// connection comes from the environment profile (loadClientConnectConfig),
// so TEMPORAL_PROFILE=local|cloud picks the server with no code change.
import {
  approveUpdate,
  type DailyEditionResult,
  DEFAULT_APPROVAL_TIMEOUT,
  type EditionDate,
  type EditionProgress,
  editionWorkflowId,
  NEWSROOM_TASK_QUEUE,
  parseEditionDate,
  progressQuery,
  rejectUpdate,
} from '@newsroom/core';
import { Client, Connection, WorkflowNotFoundError } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { getEditionRow } from './editions';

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

export type ProgressState =
  | { kind: 'running'; progress: EditionProgress }
  | { kind: 'finished'; result: DailyEditionResult }
  | { kind: 'not-running'; editionStatus?: string }
  | { kind: 'unreachable'; error: string };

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

/**
 * Current state of one date's edition: live progress from progressQuery while the
 * workflow runs; its result once finished; otherwise the SQLite edition status
 * (or nothing, if that date has no edition yet).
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
  const handle = client.workflow.getHandle(editionWorkflowId(editionDate));
  try {
    const description = await handle.describe();
    if (description.status.name === 'RUNNING') {
      const progress = await handle.query(progressQuery);
      return { kind: 'running', progress };
    }
    const result = (await handle.result()) as DailyEditionResult;
    return { kind: 'finished', result };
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

/** Starts today's edition with approval required (the console's "Run now"). */
export async function startEdition(date: string): Promise<ActionOutcome> {
  try {
    const editionDate = parseEditionDate(date);
    const client = await temporalClient();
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

/** Sends the approve update; a validator refusal comes back as the message, verbatim. */
export async function approveEdition(date: string): Promise<ActionOutcome> {
  try {
    const client = await temporalClient();
    const handle = client.workflow.getHandle(editionWorkflowId(parseEditionDate(date)));
    await handle.executeUpdate(approveUpdate);
    return { ok: true, message: `Approved ${date}; publishing now.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

/** Sends the reject update; a validator refusal comes back as the message, verbatim. */
export async function rejectEdition(date: string): Promise<ActionOutcome> {
  try {
    const client = await temporalClient();
    const handle = client.workflow.getHandle(editionWorkflowId(parseEditionDate(date)));
    await handle.executeUpdate(rejectUpdate, { args: ['Rejected from the console'] });
    return { ok: true, message: `Rejected ${date}; it will not be published.` };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

// Reports one edition's outcome in one command:
//   `pnpm --filter @newsroom/worker edition:report [YYYY-MM-DD]`
// Defaults to today in the edition time zone. Prints the run's status,
// story counts, and which stories were dropped and why (in the console
// panel's exact wording, via edition-report-format.ts) — the morning
// check LEARNING.md proposal 2 asked for. Read-only: it only describes,
// queries, and reads results; it never starts or signals anything.
import {
  DAILY_EDITION_SCHEDULE_ID,
  type DailyEditionResult,
  type EditionDate,
  editionDateForInstant,
  editionWorkflowId,
  parseEditionDate,
  progressQuery,
  SCHEDULED_BY_ID_ATTRIBUTE,
  SCHEDULED_START_TIME_ATTRIBUTE,
} from '@newsroom/core';
import { Client, Connection, type WorkflowHandle, WorkflowNotFoundError } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { formatEditionReport } from './edition-report-format.ts';

/** The edition's time zone — the same rule the console and start-edition.ts use. */
const EDITION_TIME_ZONE = process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto';

function errorMessage(err: unknown): string {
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

interface EditionRun {
  handle: WorkflowHandle;
  source: 'manual' | 'scheduled';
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
 * preferring a running run, then the latest start.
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
  if (!best) return undefined;
  return { handle: client.workflow.getHandle(best.workflowId), source: 'scheduled', workflowId: best.workflowId };
}

const args = process.argv.slice(2);
if (args.length > 1) {
  console.error('Usage: edition:report [YYYY-MM-DD]');
  process.exit(1);
}
const arg = args[0];

let editionDate: EditionDate;
try {
  let dateArg = arg;
  if (!dateArg) {
    dateArg = new Intl.DateTimeFormat('en-CA', {
      timeZone: EDITION_TIME_ZONE,
    }).format(new Date());
  }
  editionDate = parseEditionDate(dateArg);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

let connection: Connection | undefined;
try {
  const config = loadClientConnectConfig();
  connection = await Connection.connect(config.connectionOptions);
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const run = await findEditionRun(client, editionDate);
  if (!run) {
    console.log(
      `Edition ${editionDate}: no workflow run found (no edition-${editionDate} run and no daily-edition scheduled run for that date).`,
    );
  } else {
    const description = await run.handle.describe();
    if (description.status.name === 'RUNNING') {
      const progress = await run.handle.query(progressQuery);
      console.log(
        formatEditionReport({
          editionDate,
          source: run.source,
          workflowId: run.workflowId,
          data: { kind: 'running', progress },
        }),
      );
    } else if (description.status.name === 'COMPLETED') {
      const result = (await run.handle.result()) as DailyEditionResult;
      console.log(
        formatEditionReport({
          editionDate,
          source: run.source,
          workflowId: run.workflowId,
          data: { kind: 'finished', result },
        }),
      );
    } else {
      let failureMessage: string | undefined;
      try {
        await run.handle.result();
      } catch (err) {
        failureMessage = errorMessage(err);
      }
      console.log(
        formatEditionReport({
          editionDate,
          source: run.source,
          workflowId: run.workflowId,
          data: { kind: 'failed', statusName: description.status.name, failureMessage },
        }),
      );
    }
  }
} catch (err) {
  console.error(`edition:report: ${errorMessage(err)}`);
  process.exitCode = 1;
} finally {
  await connection?.close();
}

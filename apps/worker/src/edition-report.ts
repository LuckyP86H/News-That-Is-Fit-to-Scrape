// Reports one edition's outcome in one command:
//   `pnpm --filter @newsroom/worker edition:report [YYYY-MM-DD]`
// Defaults to today in the edition time zone. Prints the run's status,
// story counts, and which stories were dropped and why (in the console
// panel's exact wording, via edition-report-format.ts) — the morning
// check LEARNING.md proposal 2 asked for. Read-only: it only describes,
// queries, and reads results; it never starts or signals anything.
// Temporal keeps a finished run only for its namespace retention (24 hours
// on the local dev server); `pnpm status` covers older days from the database.
import { type DroppedStory, type EditionDate, parseEditionDate, retryText } from '@newsroom/core';
import { type EditionRunFacts, openDbReadOnly, stillDropped } from '@newsroom/core/db';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { type EditionReportData, formatEditionReport } from './edition-report-format.ts';
import { describeEditionRun, errorMessage } from './edition-runs.ts';
import { clippedRetry } from './status-format.ts';

/** The edition's time zone — the same rule the console and start-edition.ts use. */
const EDITION_TIME_ZONE = process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto';

/**
 * The run's drops minus any story `story:backfill` has since added back, the
 * filter `pnpm status` and the console apply. Best-effort: without a readable
 * database the run's own list is shown as recorded. A payload with no
 * `droppedStories` key (a run predating drop recording) stays that way.
 */
function stillDroppedStories(dropped: DroppedStory[] | undefined): DroppedStory[] | undefined {
  if (dropped === undefined || dropped.length === 0) return dropped;
  try {
    return stillDropped(openDbReadOnly(), dropped);
  } catch {
    return dropped;
  }
}

/** The report's data for a run; undefined for a run whose worker did not answer the progress query. */
function reportData(run: EditionRunFacts): EditionReportData | undefined {
  switch (run.state) {
    case 'running':
      return run.progress
        ? {
            kind: 'running',
            progress: {
              ...run.progress,
              droppedStories: stillDroppedStories(run.progress.droppedStories) as DroppedStory[],
            },
          }
        : undefined;
    case 'completed':
      return {
        kind: 'finished',
        result: { ...run.result, droppedStories: stillDroppedStories(run.result.droppedStories) as DroppedStory[] },
      };
    case 'ended':
      return { kind: 'failed', statusName: run.status, ...(run.message ? { failureMessage: run.message } : {}) };
  }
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
  const run = await describeEditionRun(client, editionDate, EDITION_TIME_ZONE);
  const data = run && reportData(run);
  if (!run) {
    console.log(
      `Edition ${editionDate}: no workflow run found (no edition-${editionDate} run and no daily-edition scheduled run for that date).`,
    );
  } else if (run.state === 'running' && run.retry) {
    console.log(
      `Edition ${editionDate} (${run.source} run ${run.workflowId})\nStatus: ${retryText(clippedRetry(run.retry, 200), EDITION_TIME_ZONE)}`,
    );
  } else if (!data) {
    console.log(
      `Edition ${editionDate} (${run.source} run ${run.workflowId})\nStatus: running (no worker answered the progress query)`,
    );
  } else {
    console.log(
      formatEditionReport({
        editionDate,
        source: run.source,
        workflowId: run.workflowId,
        data,
        timeZone: EDITION_TIME_ZONE,
      }),
    );
  }
} catch (err) {
  console.error(`edition:report: ${errorMessage(err)}`);
  process.exitCode = 1;
} finally {
  await connection?.close();
}

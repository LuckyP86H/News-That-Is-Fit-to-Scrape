// Makes one episode by hand:
//   `pnpm podcast:make <YYYY-MM-DD> <en|zh> [--week] [--fresh] [--no-wait]`
// One edition's episode, or with --week the weekly show for the 7 days ending
// on the date (what the Saturday schedule makes). Starts `episodeWorkflow`
// under the scheduled run's ID (episode-<date>-<lang>, or
// episode-week-<date>-<lang>), so an episode already made is refused; --fresh
// makes it again with a newly written script. A make started here is on
// demand: it works in a language switched off for schedules (languages.<lang>.enabled),
// but still needs published editions and stays within the speech budget.
// Needs a running worker.
import { PODCAST_LANGUAGES, type PodcastLanguage, parseEditionDate } from '@newsroom/core';
import { Client, Connection, WorkflowExecutionAlreadyStartedError, WorkflowIdReusePolicy } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { TASK_QUEUE } from './queues.ts';
import { addDays, WEEK_DAYS, weeklyEpisodeId } from './workflows/episode.ts';
import { episodeWorkflow } from './workflows/index.ts';

const USAGE = 'Usage: pnpm podcast:make <YYYY-MM-DD> <en|zh> [--week] [--fresh] [--no-wait]';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const [date, language, ...extra] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const unknown = flags.filter((f) => !['--fresh', '--no-wait', '--week'].includes(f));
if (!date || !(PODCAST_LANGUAGES as readonly string[]).includes(language ?? '') || extra.length || unknown.length) {
  console.error(USAGE);
  process.exit(1);
}
let editionDate: string;
try {
  editionDate = parseEditionDate(date);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
const fresh = flags.includes('--fresh');
const week = flags.includes('--week');
const fromDate = week ? addDays(editionDate, -(WEEK_DAYS - 1)) : undefined;
const workflowId = week
  ? weeklyEpisodeId(editionDate, language as PodcastLanguage)
  : `episode-${editionDate}-${language}`;

const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const handle = await client.workflow.start(episodeWorkflow, {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [
      {
        editionDate,
        language: language as PodcastLanguage,
        ...(fromDate ? { fromDate } : {}),
        onDemand: true,
        ...(fresh ? { fresh } : {}),
      },
    ],
    workflowIdReusePolicy: fresh
      ? WorkflowIdReusePolicy.ALLOW_DUPLICATE
      : WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
  });
  console.log(
    `Started ${handle.workflowId} (run ${handle.firstExecutionRunId})${fromDate ? `: the week ${fromDate} to ${editionDate}` : ''}`,
  );
  if (!flags.includes('--no-wait')) {
    const result = await handle.result();
    console.log(
      `Episode ready: ${result.audioKey}, ${result.durationSeconds} s${result.pageUpdated ? '' : ' (the day page was not re-exported: run pnpm export:edition)'}`,
    );
  }
} catch (err) {
  if (err instanceof WorkflowExecutionAlreadyStartedError) {
    console.error(`${workflowId} is already running or already made; use --fresh to make it again once it has ended`);
  } else {
    const cause = err instanceof Error && err.cause instanceof Error ? `: ${err.cause.message}` : '';
    console.error(`${err instanceof Error ? err.message : String(err)}${cause}`);
  }
  process.exitCode = 1;
} finally {
  await connection.close();
}

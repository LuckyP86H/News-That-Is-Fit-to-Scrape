// Makes one episode by hand:
//   `pnpm podcast:make <YYYY-MM-DD> <en|zh> [--fresh] [--no-wait]`
// Starts `episodeWorkflow` under the same ID the daily edition uses
// (episode-<date>-<lang>), so a date already made is refused; --fresh makes it
// again with a newly written script. Needs a running worker.
import { PODCAST_LANGUAGES, type PodcastLanguage, parseEditionDate } from '@newsroom/core';
import { Client, Connection, WorkflowExecutionAlreadyStartedError, WorkflowIdReusePolicy } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { TASK_QUEUE } from './queues.ts';
import { episodeWorkflow } from './workflows/index.ts';

const USAGE = 'Usage: pnpm podcast:make <YYYY-MM-DD> <en|zh> [--fresh] [--no-wait]';
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const [date, language, ...extra] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const unknown = flags.filter((f) => f !== '--fresh' && f !== '--no-wait');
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
const workflowId = `episode-${editionDate}-${language}`;

const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const handle = await client.workflow.start(episodeWorkflow, {
    taskQueue: TASK_QUEUE,
    workflowId,
    args: [{ editionDate, language: language as PodcastLanguage, ...(fresh ? { fresh } : {}) }],
    workflowIdReusePolicy: fresh
      ? WorkflowIdReusePolicy.ALLOW_DUPLICATE
      : WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
  });
  console.log(`Started ${handle.workflowId} (run ${handle.firstExecutionRunId})`);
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

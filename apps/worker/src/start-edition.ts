// Starts one edition workflow: `pnpm --filter @newsroom/worker start-edition [YYYY-MM-DD]`
// The workflow ID is edition-<date>, so Temporal refuses a second concurrent run for the same date.
import { editionWorkflowId, parseEditionDate } from '@newsroom/core';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { TASK_QUEUE } from './queues.ts';
import { dailyEditionWorkflow } from './workflows/index.ts';

const arg = process.argv[2];
const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto' }).format(
  new Date(),
);
const editionDate = parseEditionDate(arg ?? today);

const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const handle = await client.workflow.start(dailyEditionWorkflow, {
    taskQueue: TASK_QUEUE,
    workflowId: editionWorkflowId(editionDate),
    args: [{ editionDate }],
  });
  console.log(`Started ${handle.workflowId} (run ${handle.firstExecutionRunId})`);
} finally {
  await connection.close();
}

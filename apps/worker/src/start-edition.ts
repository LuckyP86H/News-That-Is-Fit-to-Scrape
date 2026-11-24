// Starts one edition workflow:
//   `pnpm --filter @newsroom/worker start-edition [YYYY-MM-DD] [--require-approval] [--approval-timeout '2 hours']`
// The workflow ID is edition-<date>, so Temporal refuses a second concurrent run for the same date.
// Without --require-approval the edition publishes automatically once rendered (Step 4 behaviour);
// with it, the workflow waits in awaiting-approval for the console's approve/reject update,
// and auto-publishes when the approval timeout passes (plan Section 2.3 decision 10).
import { DEFAULT_APPROVAL_TIMEOUT, editionWorkflowId, parseEditionDate } from '@newsroom/core';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { TASK_QUEUE } from './queues.ts';
import { dailyEditionWorkflow } from './workflows/index.ts';

const flags = process.argv.slice(2);
const requireApproval = flags.includes('--require-approval');
const timeoutAt = flags.indexOf('--approval-timeout');
const approvalTimeout = timeoutAt >= 0 ? flags[timeoutAt + 1] : undefined;
const arg = flags.find((a) => !a.startsWith('--') && a !== approvalTimeout);
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto',
}).format(new Date());
const editionDate = parseEditionDate(arg ?? today);

const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const handle = await client.workflow.start(dailyEditionWorkflow, {
    taskQueue: TASK_QUEUE,
    workflowId: editionWorkflowId(editionDate),
    args: [
      {
        editionDate,
        approval: requireApproval ? 'required' : 'auto',
        approvalTimeout: approvalTimeout ?? DEFAULT_APPROVAL_TIMEOUT,
      },
    ],
  });
  console.log(
    `Started ${handle.workflowId} (run ${handle.firstExecutionRunId}, approval: ${requireApproval ? `required, timeout ${approvalTimeout ?? DEFAULT_APPROVAL_TIMEOUT}` : 'auto'})`,
  );
} finally {
  await connection.close();
}

// Starts one edition workflow:
//   `pnpm --filter @newsroom/worker start-edition [YYYY-MM-DD] [--require-approval] [--approval-timeout '2 hours']`
// The workflow ID is edition-<date>, so Temporal refuses a second concurrent run for the same date.
// Without --require-approval the edition publishes automatically once rendered (Step 4 behaviour);
// with it, the workflow waits in awaiting-approval for the console's approve/reject update,
// and auto-publishes when the approval timeout passes (plan Section 2.3 decision 10).
import {
  type DailyEditionInput,
  DEFAULT_APPROVAL_TIMEOUT,
  editionWorkflowId,
  parseEditionDate,
  validateDailyEditionInput,
} from '@newsroom/core';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { TASK_QUEUE } from './queues.ts';
import { dailyEditionWorkflow } from './workflows/index.ts';

const flags = process.argv.slice(2);
const requireApproval = flags.includes('--require-approval');
const timeoutAt = flags.indexOf('--approval-timeout');
if (timeoutAt >= 0 && (flags[timeoutAt + 1] === undefined || flags[timeoutAt + 1]?.startsWith('--'))) {
  console.error(`--approval-timeout needs a value (examples: '2 hours', '30 minutes', '5 seconds')`);
  process.exit(1);
}
const approvalTimeout = timeoutAt >= 0 ? flags[timeoutAt + 1] : undefined;
const arg = flags.find((a) => !a.startsWith('--') && a !== approvalTimeout);
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto',
}).format(new Date());
const editionDate = parseEditionDate(arg ?? today);

const input: DailyEditionInput = {
  editionDate,
  approval: requireApproval ? 'required' : 'auto',
  approvalTimeout: approvalTimeout ?? DEFAULT_APPROVAL_TIMEOUT,
};
// Fail fast on an invalid approval mode or timeout (PR #16 review): the same
// validation the workflow runs at its top, but here it fires at parse time,
// before a connection is opened or any workflow is started.
try {
  validateDailyEditionInput(input);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const handle = await client.workflow.start(dailyEditionWorkflow, {
    taskQueue: TASK_QUEUE,
    workflowId: editionWorkflowId(editionDate),
    args: [input],
  });
  console.log(
    `Started ${handle.workflowId} (run ${handle.firstExecutionRunId}, approval: ${requireApproval ? `required, timeout ${input.approvalTimeout}` : 'auto'})`,
  );
} finally {
  await connection.close();
}

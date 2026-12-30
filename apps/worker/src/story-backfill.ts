// Backfill one dropped story into its edition:
//   `pnpm story:backfill <storyId>` (root) or
//   `pnpm --filter @newsroom/worker story:backfill <storyId>`
// Runs storyWorkflow again on the running worker (it needs the worker and
// Temporal up, and spends what one story's summary and checks cost on the
// configured models). A summary that fails the fact check again changes
// nothing. One that passes is added to the edition: for a published edition
// the local files and count are refreshed and the web export runs (to R2, or
// to NEWSROOM_EXPORT_DIR when set). The steps are in backfill-story.ts.
import { PROMPT_VERSION } from '@newsroom/core';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { editionActivities } from './activities/editions.ts';
import { defaultDeps } from './activities/index.ts';
import { publishActivities } from './activities/publish.ts';
import { backfillStory, backfillStoryReport } from './backfill-story.ts';
import { TASK_QUEUE } from './queues.ts';
import { storyWorkflow } from './workflows/index.ts';

const args = process.argv.slice(2);
const storyId = Number(args[0]);
if (args.length !== 1 || !Number.isInteger(storyId) || storyId < 1) {
  console.error('Usage: story:backfill <storyId>');
  process.exit(1);
}

const deps = defaultDeps();
const editions = editionActivities(deps);
const publish = publishActivities(deps);
const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
let ok = false;
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  console.log(`Running story-${storyId} again (summary and fact check)…`);
  const outcome = await backfillStory(
    {
      db: deps.db,
      runStory: async (id) => {
        // The same ID as the edition's child, so its history sits beside the dropped run's.
        await client.workflow.execute(storyWorkflow, {
          taskQueue: TASK_QUEUE,
          workflowId: `story-${id}`,
          args: [{ storyId: id, promptVersion: PROMPT_VERSION }],
        });
      },
      refreshPublishedEdition: (input) => editions.refreshPublishedEdition(input),
      renderEdition: (input) => editions.renderEdition(input),
      exportEdition: (input) => publish.exportEdition(input),
    },
    storyId,
  );
  const report = backfillStoryReport(storyId, outcome);
  ok = report.ok;
  (ok ? console.log : console.error)(report.text);
} finally {
  await connection.close();
}
process.exit(ok ? 0 : 1);

import { fileURLToPath } from 'node:url';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { NativeConnection, Worker } from '@temporalio/worker';
import { createActivities, defaultDeps } from './activities/index.ts';
import { LLM_TASK_QUEUE, TASK_QUEUE } from './queues.ts';

export { LLM_TASK_QUEUE, TASK_QUEUE } from './queues.ts';

// The connection comes from Temporal's profile file, chosen by TEMPORAL_PROFILE (local or cloud).
const config = loadClientConnectConfig();
const connection = await NativeConnection.connect(config.connectionOptions);
try {
  const { summarizeStory, ...newsroomActivities } = createActivities(defaultDeps());
  // Newsroom worker: workflows plus every activity except the LLM one.
  const newsroom = await Worker.create({
    connection,
    namespace: config.namespace ?? 'default',
    taskQueue: TASK_QUEUE,
    workflowsPath: fileURLToPath(new URL('./workflows/index.ts', import.meta.url)),
    activities: newsroomActivities,
  });
  // LLM worker: one summary at a time — the local model is the bottleneck (plan Section 4.4).
  const llmWorker = await Worker.create({
    connection,
    namespace: config.namespace ?? 'default',
    taskQueue: LLM_TASK_QUEUE,
    activities: { summarizeStory },
    maxConcurrentActivityTaskExecutions: 1,
  });
  await Promise.all([newsroom.run(), llmWorker.run()]);
} finally {
  await connection.close();
}

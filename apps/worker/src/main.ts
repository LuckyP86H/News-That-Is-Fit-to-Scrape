import { fileURLToPath } from 'node:url';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { NativeConnection, Worker } from '@temporalio/worker';
import { createActivities, defaultDeps } from './activities/index.ts';

export const TASK_QUEUE = 'newsroom';

// The connection comes from Temporal's profile file, chosen by TEMPORAL_PROFILE (local or cloud).
const config = loadClientConnectConfig();
const connection = await NativeConnection.connect(config.connectionOptions);
try {
  const worker = await Worker.create({
    connection,
    namespace: config.namespace ?? 'default',
    taskQueue: TASK_QUEUE,
    workflowsPath: fileURLToPath(new URL('./workflows/index.ts', import.meta.url)),
    activities: createActivities(defaultDeps()),
  });
  await worker.run();
} finally {
  await connection.close();
}

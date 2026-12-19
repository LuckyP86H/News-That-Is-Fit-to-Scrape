import { fileURLToPath } from 'node:url';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { AiSdkPlugin } from '@temporalio/vercel-ai-sdk';
import { NativeConnection, Worker } from '@temporalio/worker';
import { ollama } from 'ollama-ai-provider-v2';
import { createActivities, defaultDeps, describeModelChains, modelChainWarnings } from './activities/index.ts';
import { createSleepLockManager } from './power.ts';
import { AUDIO_TASK_QUEUE, LLM_TASK_QUEUE, TASK_QUEUE } from './queues.ts';
import { liveScheduleDrift, scheduleDriftWarning } from './schedule.ts';
import { activitiesByQueue } from './worker-queues.ts';

export { AUDIO_TASK_QUEUE, LLM_TASK_QUEUE, TASK_QUEUE } from './queues.ts';

// The connection comes from Temporal's profile file, chosen by TEMPORAL_PROFILE (local or cloud).
const config = loadClientConnectConfig();
const connection = await NativeConnection.connect(config.connectionOptions);
const sleepLocks = createSleepLockManager();
try {
  const deps = defaultDeps();
  console.log(`Model chains: ${describeModelChains(deps)}`);
  for (const warning of modelChainWarnings(deps)) console.warn(`Warning: ${warning}`);
  // Restarting the worker never updates the server-side schedules: say so when
  // they lag the code (a skipped `pnpm schedule:upsert`). In the background, so
  // the check can neither delay nor stop the workers.
  void (async () => {
    const clientConnection = await Connection.connect(config.connectionOptions);
    try {
      const client = new Client({ connection: clientConnection, namespace: config.namespace ?? 'default' });
      const warning = scheduleDriftWarning(await liveScheduleDrift(client.schedule));
      if (warning) console.warn(`Warning: ${warning}`);
    } finally {
      await clientConnection.close();
    }
  })().catch((err: unknown) =>
    console.warn(
      `Warning: could not compare the live schedules with the code: ${err instanceof Error ? err.message : String(err)}`,
    ),
  );
  const byQueue = activitiesByQueue(createActivities(deps));
  // Step 10: the deep-dive agent's model calls become activities through
  // this plugin; its model provider is the same local Ollama as the rest
  // of the newsroom. The provider's type predates the plugin's ProviderV4
  // surface, hence the narrow cast — the runtime shape (a callable
  // provider with languageModel()) is what the plugin consumes. One plugin
  // instance is registered on both workers: the newsroom worker needs it
  // for the workflows bundle's polyfills, and the llm worker serves the
  // deep dive's invokeModel activities, which the workflow routes to the
  // llm queue so the one-model-at-a-time rule holds for the agent too.
  const aiSdkPlugin = new AiSdkPlugin({ modelProvider: ollama as never });
  // Newsroom worker: workflows plus every non-LLM activity (and discardSummary, a pure SQLite delete).
  const newsroom = await Worker.create({
    connection,
    namespace: config.namespace ?? 'default',
    taskQueue: TASK_QUEUE,
    workflowsPath: fileURLToPath(new URL('./workflows/index.ts', import.meta.url)),
    activities: sleepLocks.wrapActivities(byQueue[TASK_QUEUE]),
    plugins: [aiSdkPlugin],
  });
  // LLM worker: serialized (1) when local Ollama leads the writer chain so M3 memory is never contended;
  // up to 3 concurrent calls when a hosted API leads the chain (overridable via NEWSROOM_LLM_CONCURRENCY).
  // Local model calls still take turns inside the process (`acquireLocalModel`), so a hosted outage
  // that sends all three to Ollama, or the always-local Hacker News check, never runs them at once.
  const hostedWriterLead =
    deps.models?.writer?.[0]?.provider !== undefined && deps.models.writer[0].provider !== 'ollama';
  const configuredLlmConcurrency = Number(process.env.NEWSROOM_LLM_CONCURRENCY);
  const llmConcurrency =
    Number.isInteger(configuredLlmConcurrency) && configuredLlmConcurrency >= 1
      ? configuredLlmConcurrency
      : hostedWriterLead
        ? 3
        : 1;
  const llmWorker = await Worker.create({
    connection,
    namespace: config.namespace ?? 'default',
    taskQueue: LLM_TASK_QUEUE,
    activities: sleepLocks.wrapActivities(byQueue[LLM_TASK_QUEUE]),
    plugins: [aiSdkPlugin],
    maxConcurrentActivityTaskExecutions: llmConcurrency,
  });
  // Audio worker: podcast synthesis only, one episode at a time.
  const audioWorker = await Worker.create({
    connection,
    namespace: config.namespace ?? 'default',
    taskQueue: AUDIO_TASK_QUEUE,
    activities: sleepLocks.wrapActivities(byQueue[AUDIO_TASK_QUEUE]),
    maxConcurrentActivityTaskExecutions: 1,
  });
  await Promise.all([newsroom.run(), llmWorker.run(), audioWorker.run()]);
} finally {
  sleepLocks.dispose();
  await connection.close();
}

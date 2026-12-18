import { fileURLToPath } from 'node:url';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { AiSdkPlugin } from '@temporalio/vercel-ai-sdk';
import { NativeConnection, Worker } from '@temporalio/worker';
import { ollama } from 'ollama-ai-provider-v2';
import { createActivities, defaultDeps, describeModelChains } from './activities/index.ts';
import { createSleepLockManager } from './power.ts';
import { AUDIO_TASK_QUEUE, LLM_TASK_QUEUE, TASK_QUEUE } from './queues.ts';

export { AUDIO_TASK_QUEUE, LLM_TASK_QUEUE, TASK_QUEUE } from './queues.ts';

// The connection comes from Temporal's profile file, chosen by TEMPORAL_PROFILE (local or cloud).
const config = loadClientConnectConfig();
const connection = await NativeConnection.connect(config.connectionOptions);
const sleepLocks = createSleepLockManager();
try {
  const deps = defaultDeps();
  console.log(`Model chains: ${describeModelChains(deps)}`);
  const {
    summarizeStory,
    checkSummary,
    discardSummary,
    checkHackerNewsArticle,
    checkVocabulary,
    synthesizeEpisode,
    ...newsroomActivities
  } = createActivities(deps);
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
    activities: sleepLocks.wrapActivities({ ...newsroomActivities, discardSummary }),
    plugins: [aiSdkPlugin],
  });
  // LLM worker: serialized (1) when local Ollama leads the writer chain so M3 memory is never contended;
  // up to 3 concurrent calls when a hosted API leads the chain (overridable via NEWSROOM_LLM_CONCURRENCY).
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
    activities: sleepLocks.wrapActivities({
      summarizeStory,
      checkSummary,
      discardSummary,
      checkHackerNewsArticle,
      checkVocabulary,
    }),
    plugins: [aiSdkPlugin],
    maxConcurrentActivityTaskExecutions: llmConcurrency,
  });
  // Audio worker: podcast synthesis only, one episode at a time.
  const audioWorker = await Worker.create({
    connection,
    namespace: config.namespace ?? 'default',
    taskQueue: AUDIO_TASK_QUEUE,
    activities: sleepLocks.wrapActivities({ synthesizeEpisode }),
    maxConcurrentActivityTaskExecutions: 1,
  });
  await Promise.all([newsroom.run(), llmWorker.run(), audioWorker.run()]);
} finally {
  sleepLocks.dispose();
  await connection.close();
}

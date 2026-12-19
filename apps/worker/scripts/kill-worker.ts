// Worker process for the kill test (scripts/kill-test.ts) and the resilience test
// (scripts/resilience-test.ts): the production worker split (newsroom + llm queues), but
// with deterministic deps — feed fixtures, a mock model that takes ~0.9 s per call, and a
// throwaway database/data dir from the environment.
// Every activity execution is appended to KILL_TEST_LOG so the test can prove what ran after the restart.
// Fault knobs (resilience test): KILL_TEST_WAKE_FILE holding "asleep" makes the sustainable-wake
// check report a closed lid; while KILL_TEST_MODEL_FAIL_FILE exists every model call fails.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from '@newsroom/core/db';
import { AiSdkPlugin } from '@temporalio/vercel-ai-sdk';
import { DefaultLogger, NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { ollama } from 'ollama-ai-provider-v2';
import { type Activities, type ActivityDeps, createActivities } from '../src/activities/index.ts';
import { LLM_TASK_QUEUE, TASK_QUEUE } from '../src/queues.ts';
import { activitiesByQueue } from '../src/worker-queues.ts';
import { CHECK_OK, fixtureFetch, GOOD_SUMMARY, NOW, VOCABULARY_OK } from '../test/helpers.ts';

// Keep the test output to the script's own lines: the SDK's INFO logs (webpack bundle
// details, worker state changes) bury the kill-test narration.
Runtime.install({ logger: new DefaultLogger('WARN') });

const logFile = process.env.KILL_TEST_LOG;
if (!logFile || !process.env.KILL_TEST_DB || !process.env.KILL_TEST_DATA_DIR) {
  throw new Error('KILL_TEST_LOG, KILL_TEST_DB and KILL_TEST_DATA_DIR must be set');
}

const wakeFile = process.env.KILL_TEST_WAKE_FILE;
const modelFailFile = process.env.KILL_TEST_MODEL_FAIL_FILE;

/** The canned answer for each model call a story makes (the routing of test/helpers.ts newsroomModel). */
function answerFor(prompt: string): string {
  // Step 8: the self-check is a second model call per story; answer it with the passing verdict.
  if (prompt.includes('fact-checker')) return CHECK_OK;
  if (prompt.includes('vocabulary card checker')) return VOCABULARY_OK;
  if (prompt.includes('relevance filter')) return 'yes';
  return GOOD_SUMMARY;
}

const slowMockModel = new MockLanguageModelV4({
  modelId: 'mock-model',
  doStream: async (options) => {
    if (modelFailFile && existsSync(modelFailFile)) throw new Error('model unavailable (simulated outage)');
    await new Promise((resolve) => setTimeout(resolve, 900)); // long enough to be killed mid-edition
    const deltas = answerFor(JSON.stringify(options.prompt)).match(/.{1,12}/gs) ?? [];
    return {
      stream: simulateReadableStream({
        chunks: [
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 't1' },
          ...deltas.map((delta) => ({ type: 'text-delta' as const, id: 't1', delta })),
          { type: 'text-end', id: 't1' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: undefined },
            usage: {
              inputTokens: { total: 120, noCache: 120, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 60, text: 60, reasoning: undefined },
            },
          },
        ],
      }),
    };
  },
});

const deps: ActivityDeps = {
  db: openDb(process.env.KILL_TEST_DB),
  model: slowMockModel,
  modelName: 'mock-model',
  fetch: fixtureFetch(),
  now: () => NOW,
  dataDir: process.env.KILL_TEST_DATA_DIR,
  editionTimeZone: 'America/Toronto',
  maxItemAgeHours: 24 * 365 * 10,
  maxItemsPerFeed: 30,
  ...(wakeFile
    ? {
        async checkWake() {
          const asleep = existsSync(wakeFile) && readFileSync(wakeFile, 'utf8').trim() === 'asleep';
          return asleep
            ? { sustainable: false, reason: 'clamshell-sleep' as const }
            : { sustainable: true, reason: 'awake' as const };
        },
      }
    : {}),
  // Step 12: only when the driver asks for it (the export-success replay
  // fixture recording) does the export succeed, against a recording fake
  // — never the real bucket. Unset, the export fails as not-configured,
  // which is what the kill test's runs have always recorded.
  ...(process.env.KILL_TEST_EXPORT_OK === '1'
    ? {
        exportUploader: {
          async put({ key }: { key: string }) {
            appendFileSync(logFile, `${new Date().toISOString()} exportPut ${key}\n`);
          },
        },
      }
    : {}),
};

const acts = createActivities(deps);
const logged: Record<string, (...args: never[]) => Promise<unknown>> = {};
for (const [name, fn] of Object.entries(acts)) {
  logged[name] = async (...args: never[]) => {
    appendFileSync(logFile, `${new Date().toISOString()} ${name} ${JSON.stringify(args)}\n`);
    return (fn as (...a: never[]) => Promise<unknown>)(...args);
  };
}
// The production split (worker-queues.ts), so the kill test cannot drift from main.ts.
const byQueue = activitiesByQueue(logged as unknown as Activities);

const connection = await NativeConnection.connect({ address: process.env.TEMPORAL_ADDRESS ?? 'localhost:7233' });
const newsroom = await Worker.create({
  connection,
  taskQueue: TASK_QUEUE,
  workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
  activities: byQueue[TASK_QUEUE],
  // Step 10: the workflows bundle needs the AI SDK plugin's bundler polyfills to load.
  plugins: [new AiSdkPlugin({ modelProvider: ollama as never })],
});
const llmWorker = await Worker.create({
  connection,
  taskQueue: LLM_TASK_QUEUE,
  activities: byQueue[LLM_TASK_QUEUE],
  maxConcurrentActivityTaskExecutions: 1,
});
appendFileSync(logFile, `${new Date().toISOString()} WORKER_READY\n`);
await Promise.all([newsroom.run(), llmWorker.run()]);

import { fileURLToPath } from 'node:url';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { ping } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, testDeps } from './helpers.ts';

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => {
  await env?.teardown();
});

test('ping workflow runs its activity through a real worker', async () => {
  const worker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: 'test',
    workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
    plugins: [aiSdkTestPlugin()],
    activities: createActivities(testDeps()),
  });
  const result = await worker.runUntil(
    env.client.workflow.execute(ping, { taskQueue: 'test', workflowId: 'ping-test', args: ['hello'] }),
  );
  expect(result).toBe('pong: hello');
});

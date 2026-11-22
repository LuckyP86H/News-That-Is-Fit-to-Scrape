// Workflow code runs in Temporal's deterministic sandbox:
// no I/O, no Node APIs, no database. Import only @newsroom/core contracts and activity *types*.
import { proxyActivities } from '@temporalio/workflow';
import type * as activities from '../activities/index.ts';

const { echo } = proxyActivities<typeof activities>({ startToCloseTimeout: '10 seconds' });

/** Placeholder until Step 4's dailyEditionWorkflow: proves the worker, bundler and client are wired up. */
export async function ping(message: string): Promise<string> {
  return await echo(message);
}

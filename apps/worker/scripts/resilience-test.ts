// The resilience test: the laptop-sleep and degraded-run failures of the 2026-12-08..18
// audit, replayed end to end against a real Temporal dev server and a real worker process
// (scripts/kill-worker.ts: the production queue split with deterministic deps).
//
//   A. 2026-12-11/15/17 shape — the lid is closed at the 06:30 slot. The run must wait at
//      the sustainable-wake gate without fetching, clustering or summarizing anything,
//      survive a worker SIGKILL during the wait, and publish a complete edition once the lid
//      opens.
//   B. 2026-12-15/17/18 shape — every model call fails mid-run. The circuit breaker must roll
//      the edition back (no edition row, no stories, every article freed, spend kept) and
//      fail retryably; the schedule action's own retry policy then re-runs it and publishes
//      a complete edition once the outage clears. Nothing degraded is ever published.
//
// Needs a Temporal dev server on localhost:7233 (in-memory is fine; TEMPORAL_ADDRESS overrides the address, e.g. to run beside another checkout's server):
//   temporal server start-dev
// Then:  pnpm resilience-test
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { progressQuery } from '@newsroom/core';
import { openDb, schema } from '@newsroom/core/db';
import { Client, Connection, type WorkflowHandle } from '@temporalio/client';
import { eq, like } from 'drizzle-orm';
import { dailyEditionScheduleOptions } from '../src/schedule.ts';
import { dailyEditionWorkflow } from '../src/workflows/index.ts';

const EDITION_DATE = '2026-11-22';
const WORKER_SCRIPT = fileURLToPath(new URL('./kill-worker.ts', import.meta.url));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const workers: ChildProcess[] = [];

function fail(message: string): never {
  console.error(`RESILIENCE TEST FAILED: ${message}`);
  for (const w of workers) w.kill('SIGKILL');
  process.exit(1);
}

const address = process.env.TEMPORAL_ADDRESS ?? 'localhost:7233';
const connection = await Connection.connect({ address }).catch(() => null);
if (!connection) fail(`no Temporal server on ${address} — start one with: temporal server start-dev`);
const client = new Client({ connection });

interface Scratch {
  dir: string;
  dbPath: string;
  dataDir: string;
  logFile: string;
  wakeFile: string;
  modelFailFile: string;
}

function scratch(label: string): Scratch {
  const dir = mkdtempSync(join(tmpdir(), `newsroom-resilience-${label}-`));
  console.log(`[${label}] scratch dir: ${dir}`);
  return {
    dir,
    dbPath: join(dir, 'newsroom.db'),
    dataDir: join(dir, 'data'),
    logFile: join(dir, 'activities.log'),
    wakeFile: join(dir, 'wake-state'),
    modelFailFile: join(dir, 'model-outage'),
  };
}

function startWorker(s: Scratch, label: string): ChildProcess {
  const child = spawn(process.execPath, [WORKER_SCRIPT], {
    env: {
      ...process.env,
      KILL_TEST_DB: s.dbPath,
      KILL_TEST_DATA_DIR: s.dataDir,
      KILL_TEST_LOG: s.logFile,
      KILL_TEST_WAKE_FILE: s.wakeFile,
      KILL_TEST_MODEL_FAIL_FILE: s.modelFailFile,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  workers.push(child);
  console.log(`worker ${label} started (pid ${child.pid})`);
  return child;
}

async function waitFor(condition: () => boolean, what: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await sleep(500);
  }
  fail(`timed out waiting for ${what}`);
}

/** Activity-log lines `<iso> <activity> <args>` (and WORKER_READY markers). */
const logLines = (s: Scratch) =>
  existsSync(s.logFile) ? readFileSync(s.logFile, 'utf8').split('\n').filter(Boolean) : [];
const ran = (s: Scratch, activity: string, since = new Date(0)) =>
  logLines(s).filter((l) => l.includes(` ${activity} `) && new Date(l.slice(0, 24)) >= since);
const readyCount = (s: Scratch) => logLines(s).filter((l) => l.includes('WORKER_READY')).length;

/** The edition is complete and published exactly once: one summary per story, counts agree. */
function assertCompleteEdition(s: Scratch, result: { stage: string; storiesDone: number; storiesTotal: number }) {
  if (result.stage !== 'published') fail(`expected stage published, got ${result.stage}`);
  const db = openDb(s.dbPath);
  const [edition] = db.select().from(schema.editions).where(eq(schema.editions.date, EDITION_DATE)).all();
  if (edition?.status !== 'published') fail(`edition status is ${edition?.status}, expected published`);
  const stories = db.select().from(schema.stories).where(eq(schema.stories.editionDate, EDITION_DATE)).all();
  const summaries = db.select().from(schema.summaries).all();
  if (stories.length === 0) fail('no stories were created');
  for (const story of stories) {
    const count = summaries.filter((x) => x.storyId === story.id).length;
    if (count !== 1) fail(`story ${story.id} has ${count} summaries, expected exactly 1`);
  }
  if (result.storiesDone !== stories.length || result.storiesTotal !== stories.length)
    fail(`storiesDone ${result.storiesDone} / storiesTotal ${result.storiesTotal} != stories ${stories.length}`);
  if (edition.storyCount !== stories.length) fail(`edition storyCount ${edition.storyCount} != ${stories.length}`);
  const publishes = ran(s, 'publishEdition').length;
  if (publishes !== 1) fail(`publishEdition ran ${publishes} times, expected exactly 1`);
  console.log(`✓ complete edition published exactly once: ${stories.length} stories, one summary each`);
}

// ─── Scenario A: lid closed at the slot, opened later ─────────────────────────────────────
{
  const s = scratch('lid-closed');
  writeFileSync(s.wakeFile, 'asleep');
  let worker = startWorker(s, 'A1');
  await waitFor(() => readyCount(s) >= 1, 'worker A1 to be ready', 120_000);
  const handle: WorkflowHandle<typeof dailyEditionWorkflow> = await client.workflow.start(dailyEditionWorkflow, {
    taskQueue: 'newsroom',
    workflowId: `resilience-lid-closed-${Date.now()}`,
    args: [{ editionDate: EDITION_DATE, wakePollInterval: '2 seconds' }],
  });
  console.log(`[A] edition started with the lid closed: ${handle.workflowId}`);

  await waitFor(() => ran(s, 'checkSustainableWake').length >= 3, 'three sustainable-wake checks', 60_000);
  for (const step of ['fetchFeed', 'selectCandidatePool', 'clusterStories', 'summarizeStory']) {
    if (ran(s, step).length > 0) fail(`${step} ran while the lid was closed`);
  }
  const waiting = await handle.query(progressQuery);
  if (waiting.stage !== 'waiting-for-wake' || !waiting.wakeWait)
    fail(`expected the run to report waiting-for-wake with a wakeWait record, got stage '${waiting.stage}'`);
  console.log(`✓ [A] waiting at the wake gate (stage '${waiting.stage}'); nothing fetched or summarized`);

  // The wait is a durable timer: a worker crash during it loses nothing.
  worker.kill('SIGKILL');
  console.log('[A] worker A1 SIGKILLed during the wait');
  await sleep(3_000);
  const restartAt = new Date();
  worker = startWorker(s, 'A2');
  await waitFor(() => readyCount(s) >= 2, 'worker A2 to be ready', 120_000);
  await waitFor(() => ran(s, 'checkSustainableWake', restartAt).length >= 1, 'a wake check after the restart', 60_000);
  if (ran(s, 'fetchFeed').length > 0) fail('fetchFeed ran before the lid opened');
  console.log('✓ [A] the run kept waiting across the worker restart');

  const openedAt = new Date();
  writeFileSync(s.wakeFile, 'awake');
  console.log('[A] lid opened');
  const result = await handle.result().catch((err: unknown) => fail(`run did not complete: ${String(err)}`));
  const fetches = ran(s, 'fetchFeed');
  if (fetches.length === 0 || fetches.some((l) => new Date(l.slice(0, 24)) < openedAt))
    fail('a feed was fetched before the lid opened');
  console.log('✓ [A] fetching started only after the lid opened');
  assertCompleteEdition(s, result);
  worker.kill('SIGTERM');
}

// ─── Scenario B: total model outage mid-run → breaker → rollback → retry recovers ─────────
{
  const s = scratch('outage');
  writeFileSync(s.modelFailFile, 'down');
  const worker = startWorker(s, 'B');
  await waitFor(() => readyCount(s) >= 1, 'worker B to be ready', 120_000);
  // The schedule action's own retry policy; only the backoff is shortened, and kept long
  // enough to inspect the rolled-back state before the second attempt starts.
  const action = dailyEditionScheduleOptions().action;
  if (action.type !== 'startWorkflow' || !action.retry) fail('the daily schedule action has no retry policy');
  const retry = { ...action.retry, initialInterval: '20 seconds' };
  const handle = await client.workflow.start(dailyEditionWorkflow, {
    taskQueue: 'newsroom',
    workflowId: `resilience-outage-${Date.now()}`,
    args: [{ editionDate: EDITION_DATE }],
    retry,
  });
  console.log(`[B] edition started during a model outage: ${handle.workflowId}`);

  await waitFor(() => ran(s, 'rollbackEdition').length >= 1, 'the circuit breaker to roll back', 300_000);
  await sleep(1_500); // let the rollback transaction commit
  const db = openDb(s.dbPath);
  const editionRows = db.select().from(schema.editions).where(eq(schema.editions.date, EDITION_DATE)).all();
  const storyRows = db.select().from(schema.stories).where(eq(schema.stories.editionDate, EDITION_DATE)).all();
  const claimed = db.select().from(schema.storyArticles).all();
  const keptSpend = db
    .select()
    .from(schema.llmCalls)
    .where(like(schema.llmCalls.workflowId, `edition-${EDITION_DATE}-%`))
    .all();
  if (editionRows.length > 0) fail(`rollback left ${editionRows.length} edition row(s) (${editionRows[0]?.status})`);
  if (storyRows.length > 0) fail(`rollback left ${storyRows.length} stories`);
  if (claimed.length > 0) fail(`rollback left ${claimed.length} articles claimed`);
  if (keptSpend.length === 0) fail('rollback lost the failed model calls: no llm_calls rows kept for spend');
  if (ran(s, 'publishEdition').length > 0 || ran(s, 'exportEdition').length > 0)
    fail('the degraded attempt published or exported');
  if (existsSync(join(s.dataDir, 'published', `${EDITION_DATE}.md`))) fail('a degraded edition file was published');
  console.log(
    `✓ [B] breaker rolled back: no edition row, no stories, articles freed, ${keptSpend.length} failed call(s) kept for spend`,
  );

  rmSync(s.modelFailFile);
  console.log('[B] outage cleared; waiting for the schedule retry');
  const result = await handle.result().catch((err: unknown) => fail(`retry did not recover: ${String(err)}`));
  const attempts = [];
  for await (const run of client.workflow.list({ query: `WorkflowId = "${handle.workflowId}"` })) attempts.push(run);
  const statuses = attempts.map((r) => r.status.name).sort();
  if (statuses.join(',') !== 'COMPLETED,FAILED') fail(`expected one FAILED and one COMPLETED run, got ${statuses}`);
  console.log('✓ [B] attempt 1 FAILED (InsufficientStories), attempt 2 COMPLETED');
  assertCompleteEdition(s, result);
  worker.kill('SIGTERM');
}

await connection.close();
console.log('RESILIENCE TEST PASSED');
process.exit(0);

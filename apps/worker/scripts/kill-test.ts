// The Step 4 kill test (plan Step 4, item 5): start an edition, SIGKILL the worker mid-summary,
// wait past the heartbeat timeout, restart the worker, and prove from the database and the
// activity log that finished work was not redone, the edition was published exactly once, and
// the published edition is complete (storyCount == summaries == published story count).
//
// Needs a Temporal dev server on localhost:7233 (in-memory is fine; TEMPORAL_ADDRESS overrides the address, e.g. to run beside another checkout's server):
//   temporal server start-dev
// Then:  pnpm kill-test
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, schema } from '@newsroom/core/db';
import { Client, Connection } from '@temporalio/client';
import { eq } from 'drizzle-orm';
import { dailyEditionWorkflow } from '../src/workflows/index.ts';

const EDITION_DATE = '2026-11-22';
const WORKER_SCRIPT = fileURLToPath(new URL('./kill-worker.ts', import.meta.url));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message: string): never {
  console.error(`KILL TEST FAILED: ${message}`);
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), 'newsroom-kill-test-'));
const dbPath = join(dir, 'newsroom.db');
const dataDir = join(dir, 'data');
const logFile = join(dir, 'activities.log');
console.log(`kill test scratch dir: ${dir}`);

const address = process.env.TEMPORAL_ADDRESS ?? 'localhost:7233';
const connection = await Connection.connect({ address }).catch(() => null);
if (!connection) fail(`no Temporal server on ${address} — start one with: temporal server start-dev`);
const client = new Client({ connection });

function startWorker(label: string): ChildProcess {
  const child = spawn(process.execPath, [WORKER_SCRIPT], {
    env: { ...process.env, KILL_TEST_DB: dbPath, KILL_TEST_DATA_DIR: dataDir, KILL_TEST_LOG: logFile },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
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

const logLines = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : []);

// 1. Start an edition (worker A runs it).
let worker = startWorker('A');
await waitFor(() => logLines().some((l) => l.includes('WORKER_READY')), 'worker A to be ready', 120_000);
const handle = await client.workflow.start(dailyEditionWorkflow, {
  taskQueue: 'newsroom',
  workflowId: `edition-${EDITION_DATE}`,
  args: [{ editionDate: EDITION_DATE }],
});
console.log(`edition workflow started: ${handle.workflowId}`);

// 2. Wait until at least 3 summaries are done.
const db = openDb(dbPath);
const summaryCount = () => db.select().from(schema.summaries).all().length;
await waitFor(() => summaryCount() >= 3, 'at least 3 summaries', 120_000);
const completedAtKill = new Set(
  db
    .select({ storyId: schema.summaries.storyId })
    .from(schema.summaries)
    .all()
    .map((r) => r.storyId),
);
console.log(`summaries done before kill: ${completedAtKill.size} (stories ${[...completedAtKill].join(', ')})`);

// 3. SIGKILL the worker. 4. Wait 40 s, longer than the 30 s heartbeat timeout.
worker.kill('SIGKILL');
console.log('worker A SIGKILLed; waiting 40 s (heartbeat timeout is 30 s)…');
await sleep(40_000);

// 5. Restart the worker and let the edition finish.
const restartAt = new Date();
worker = startWorker('B');
const result = await handle.result().catch((err: unknown) => fail(`workflow did not complete: ${String(err)}`));
console.log(`workflow result: ${JSON.stringify(result)}`);
worker.kill('SIGTERM');

// 6. Assertions, from the database and the activity log.
if (result.stage !== 'published') fail(`expected stage published, got ${result.stage}`);
const summaries = db.select().from(schema.summaries).all();
const calls = db.select().from(schema.llmCalls).all();
for (const s of summaries) {
  // Step 8: each story also records a 'check' llm_calls row (the self-check);
  // the exactly-once claim is about the summarize calls that produce summaries.
  const okCalls = calls.filter((c) => c.storyId === s.storyId && c.ok && c.purpose === 'summarize');
  if (okCalls.length !== 1)
    fail(`story ${s.storyId} has ${okCalls.length} successful summarize llm_calls rows, expected exactly 1`);
}
console.log(
  `✓ each of the ${summaries.length} summarized stories has exactly one summary and one successful summarize llm_calls row`,
);

const afterRestart = logLines().filter((l) => new Date(l.slice(0, 24)) >= restartAt && !l.includes('WORKER_READY'));
if (afterRestart.some((l) => l.includes(' fetchFeed '))) fail('fetchFeed ran after the restart');
console.log('✓ no fetchFeed ran after the restart');

const redone = afterRestart
  .filter((l) => l.includes(' summarizeStory '))
  .flatMap((l) => JSON.parse(l.slice(l.indexOf('['))) as { storyId: number }[])
  .filter((a) => completedAtKill.has(a.storyId));
if (redone.length > 0) fail(`summarizeStory re-ran for already-finished stories: ${JSON.stringify(redone)}`);
console.log('✓ no finished story was summarized again after the restart');

const publishRuns = logLines().filter((l) => l.includes(' publishEdition ')).length;
if (publishRuns !== 1) fail(`publishEdition ran ${publishRuns} times, expected exactly 1`);
const [edition] = db.select().from(schema.editions).where(eq(schema.editions.date, EDITION_DATE)).all();
if (edition?.status !== 'published') fail(`edition status is ${edition?.status}, expected published`);
if (!existsSync(join(dataDir, 'published', `${EDITION_DATE}.md`))) fail('published edition file is missing');
console.log('✓ edition published exactly once (one publishEdition run, one published file, status published)');

// Completeness: the published edition must contain every story from the run — no story
// silently skipped. The workflow's storyCount, the summaries table, the stories table for
// this edition, and the published edition's storyCount must all agree.
const storiesForEdition = db.select().from(schema.stories).where(eq(schema.stories.editionDate, EDITION_DATE)).all();
if (storiesForEdition.length === 0) fail('no stories were created for the edition');
const summaryStoryIds = summaries.map((s) => s.storyId);
if (new Set(summaryStoryIds).size !== summaries.length)
  fail(`summaries contain duplicate storyIds: ${JSON.stringify(summaryStoryIds)}`);
for (const story of storiesForEdition) {
  const count = summaryStoryIds.filter((id) => id === story.id).length;
  if (count !== 1) fail(`story ${story.id} has ${count} summaries, expected exactly 1`);
}
if (result.storiesTotal !== storiesForEdition.length)
  fail(`workflow storiesTotal ${result.storiesTotal} != stories in DB ${storiesForEdition.length}`);
if (result.storiesDone !== summaries.length)
  fail(`workflow storiesDone ${result.storiesDone} != summaries ${summaries.length}`);
if (result.storyCount !== summaries.length)
  fail(`workflow storyCount ${result.storyCount} != summaries ${summaries.length}`);
if (!edition) fail('edition row is missing');
if (edition.storyCount !== summaries.length)
  fail(`published edition storyCount ${edition.storyCount} != summaries ${summaries.length}`);
if (result.storyCount !== edition.storyCount)
  fail(`workflow storyCount ${result.storyCount} != published story count ${edition.storyCount}`);
console.log(
  `✓ edition is complete: storyCount (${result.storyCount}) == summaries (${summaries.length}) == published story count (${edition.storyCount}); every story has exactly one summary`,
);

await connection.close();
console.log('KILL TEST PASSED');
process.exit(0);

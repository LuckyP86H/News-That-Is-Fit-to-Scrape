import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from '@temporalio/worker';
import { test } from 'vitest';
import { aiSdkTestPlugin } from './helpers.ts';

// Replays the history of the first real Step 4 edition (2026-11-22, run in this repo's
// dev environment against a local dev server; exported with
// `temporal workflow show -w edition-2026-11-22 --output json`) through the current workflow code.
// Catches non-determinism: if the workflow code no longer matches the recorded history, this fails.
// Needs no server and no LLM, so it runs in CI.
test('replays the first real edition history (edition-2026-11-22)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-22.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-2026-11-22',
  );
});

// Step 8: the edition that was started BEFORE the render-v2 deploy and was still
// waiting for approval when the patched worker took over. Its history contains
// no 'render-v2' (or 'story-workflows') patch marker, and it rendered the v1
// layout; replaying it through the current code proves in-flight runs keep
// their original commands across the patch — the property item 1's failure
// showed does not hold for arbitrary code changes.
test('replays the pre-patch edition history (edition-2026-11-24-prepatch)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-24-prepatch.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-2026-11-24',
  );
});

// Step 8: the first edition run entirely on the patched code. Its history
// records the 'render-v2' patch marker and it rendered the v2 layout
// (contents block); replay pins the post-patch command shape.
test('replays the render-v2 edition history (edition-2026-11-23-render-v2)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-23-render-v2.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-2026-11-23',
  );
});

// Step 8: the first edition whose per-story work ran in `storyWorkflow`
// children. 20 children were initiated, 19 completed and 1 failed (story-7's
// summary failed the self-check twice and the story was skipped; the edition
// still published 19/20). The history records both patch markers. Replaying
// the parent pins the child-start commands; the children's own command
// shapes are pinned by the storyWorkflow fixture below (a parent history
// does not contain its children's histories).
test('replays the child-workflow edition history (edition-2026-11-21-child-workflows)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-21-child-workflows.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-2026-11-21',
  );
});

// Step 8: the first edition run on the final code — 'render-v2' deprecated
// (its history records the marker with `deprecated: true`), 'story-workflows'
// still a `patched` gate. Replaying it pins the shipped command shape, and
// replaying the four histories above through this same code is the step's
// command-compatibility proof.
test('replays the final-code edition history (edition-2026-11-20-final)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-20-final.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-2026-11-20',
  );
});

// Step 8 (review fix round): one `storyWorkflow` child's own history — the
// fail-twice path (summarize, check, re-summarize with feedback, check,
// discard, fail). Recorded from a local test-environment run of the shipped
// code with the mock model (the proof editions' child histories live only
// on the dev server); it pins the child's command shape so a later change
// to storyWorkflow cannot silently break replay of in-flight children.
test('replays a storyWorkflow child history (story-workflow-check-failed-twice)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/story-workflow-check-failed-twice.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'story-1',
  );
});

// Step 12: the first edition run on the export code. Its history records
// the 'export-edition' patch marker and the exportEdition activity after
// publishEdition. Recorded from a local dev-server run of the shipped
// code with the mock model (fixture feeds, 20/20 stories published). The
// recording machine has no newsroom secrets file, so the export failed
// fast with the non-retryable ExportNotConfigured and the workflow
// completed with exportStatus 'failed' — the fixture pins the patched
// branch, the activity's scheduling and the failure handling. The
// success path issues the same commands; its own fixture
// (edition-2026-11-25-export-success, below) pins that too, and the
// result values of both outcomes are asserted at workflow level in
// edition-workflow.test.ts (a) and (f). Replaying the six
// histories above through this same code is the other half of the proof:
// none of them contains the marker, so none of them schedules the export.
test('replays the export edition history (edition-2026-11-26-export)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-26-export.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-2026-11-26',
  );
});

// Step 12 (review fix round): the companion success fixture — the same
// recording harness with the export seam fed a recording fake uploader
// (KILL_TEST_EXPORT_OK=1), so the export activity succeeded and the
// workflow completed with exportStatus 'exported' after exactly four
// PUTs (edition HTML, edition JSON, index.html, index.json; robots.txt
// joined the export later, in review round 2 — an activity-internal
// change that replay does not see). Together the two export fixtures pin
// both outcomes of the patched branch; the workflow-level assertions on
// the result value live in edition-workflow.test.ts (a) and (f).
test('replays the export-success edition history (edition-2026-11-25-export-success)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-25-export-success.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-2026-11-25',
  );
});

// PR #31 (page excerpts, review round 1, S5): an edition run on the
// 'page-excerpts' code. Recorded from edition-workflow.test.ts (i) in the
// time-skipping test server (fixture feeds, mock model): its history holds
// the patch marker, one listThinExcerptArticleIds and three
// enrichArticleExcerpt activities — one enriched, one http-error, and one
// that failed both attempts on HTTP 503 — and the edition still published.
// Local paths and the worker identity were scrubbed after recording (replay
// compares neither). This pins the patched branch's command sequence.
test('replays the page-excerpts edition history (edition-2026-11-27-page-excerpts)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/edition-2026-11-27-page-excerpts.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'edition-workflow-test-i',
  );
});

// P1 (vocabulary check, PR #32 review): a successful `storyWorkflow` child as
// the code before the 'vocabulary-check' patch ran it. Recorded in the
// time-skipping test server from master's workflow code with stub activities;
// the identity was scrubbed (replay does not compare it). Its history ends
// after the story check, so replaying it proves the patched code schedules no
// vocabulary check for a child that was already past that point.
test('replays a pre-vocabulary-check storyWorkflow history (story-workflow-prepatch-success)', async () => {
  const history: unknown = JSON.parse(
    readFileSync(new URL('./histories/story-workflow-prepatch-success.json', import.meta.url), 'utf8'),
  );
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    'story-1',
  );
});

// The 'vocabulary-check' and 'episode' patches and the episode workflow,
// recorded from synthetic runs in the time-skipping test environment (stand-in
// podcast activities; no real model, speech or storage).
test.each([
  ['edition-2026-11-22-podcast', 'podcast-daily'],
  ['story-workflow-vocabulary-check', 'story-1'],
  ['episode-workflow-ready', 'episode-2026-11-22-en'],
  ['episode-workflow-check-failed', 'episode-2026-11-22-zh'],
])('replays %s', async (file, workflowId) => {
  const history: unknown = JSON.parse(readFileSync(new URL(`./histories/${file}.json`, import.meta.url), 'utf8'));
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    workflowId,
  );
});

// PR #66 (weekly 'weekly-fail-when-none-made', ALLOW_DUPLICATE_FAILED_ONLY on
// the children), recorded in the time-skipping test environment with stand-in
// episode activities and synthetic dates. The pre-patch history ran on the
// code before PR #66: every language failed and the parent still COMPLETED
// with `made: []` (2026-12-12 weekly), and its child start has no reuse
// policy. Replaying it proves a run started before the deploy keeps that
// outcome and that the added reuse policy is not a command change replay
// sees. The other two pin the patched shape: the marker and the
// WeeklyEpisodeFailed failure, and a child refused as already made
// (START_CHILD_WORKFLOW_EXECUTION_FAILED) that completes the run.
test.each([
  ['weekly-episode-prepatch-none-made', 'weekly-episode-2026-12-12-prepatch'],
  ['weekly-episode-none-made', 'weekly-episode-2026-12-19-none-made'],
  ['weekly-episode-made-elsewhere', 'weekly-episode-2026-12-26-made-elsewhere'],
])('replays %s', async (file, workflowId) => {
  const history: unknown = JSON.parse(readFileSync(new URL(`./histories/${file}.json`, import.meta.url), 'utf8'));
  await Worker.runReplayHistory(
    {
      workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)),
      plugins: [aiSdkTestPlugin()],
    },
    history,
    workflowId,
  );
});

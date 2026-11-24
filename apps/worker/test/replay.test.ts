import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from '@temporalio/worker';
import { test } from 'vitest';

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
    { workflowsPath: fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url)) },
    history,
    'edition-2026-11-22',
  );
});

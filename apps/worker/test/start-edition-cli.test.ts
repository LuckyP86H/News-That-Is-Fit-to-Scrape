// start-edition validates its approval inputs at parse time (PR #16 review,
// item 3): an invalid --approval-timeout must fail fast with a clear error,
// before any connection is opened or workflow started — so these runs never
// need a Temporal server. The CLI is a plain `node src/start-edition.ts`
// (Node 24 type stripping), spawned here exactly as the package script runs it.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const WORKER_DIR = fileURLToPath(new URL('..', import.meta.url));

function runCli(args: string[]) {
  return spawnSync(process.execPath, ['src/start-edition.ts', ...args], {
    cwd: WORKER_DIR,
    encoding: 'utf8',
    timeout: 30_000,
  });
}

describe('start-edition CLI validation', () => {
  test('an unparseable --approval-timeout fails fast with the validation error', () => {
    const run = runCli(['2026-11-22', '--require-approval', '--approval-timeout', 'a while']);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/Invalid approval timeout "a while"/);
    expect(run.stdout).not.toMatch(/Started/);
  });

  test('a non-positive --approval-timeout fails fast too', () => {
    const run = runCli(['2026-11-22', '--require-approval', '--approval-timeout', '0 seconds']);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/Invalid approval timeout/);
  });

  test('--approval-timeout with no value fails fast instead of silently using the default', () => {
    const run = runCli(['2026-11-22', '--require-approval', '--approval-timeout']);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/--approval-timeout needs a value/);
  });
});

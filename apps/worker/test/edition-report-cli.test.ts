// edition-report validates its date argument at parse time: an invalid
// date must fail fast with a clear error, before any connection is opened —
// so these runs never need a Temporal server. The CLI is a plain
// `node src/edition-report.ts` (Node 24 type stripping), spawned here
// exactly as the package script runs it. Mirrors start-edition-cli.test.ts.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const WORKER_DIR = fileURLToPath(new URL('..', import.meta.url));

function runCli(args: string[]) {
  return spawnSync(process.execPath, ['src/edition-report.ts', ...args], {
    cwd: WORKER_DIR,
    encoding: 'utf8',
    timeout: 30_000,
  });
}

describe('edition-report CLI validation', () => {
  test('an invalid date format fails fast with the validation error', () => {
    const run = runCli(['not-a-date']);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/Invalid edition date "not-a-date"/);
    expect(run.stdout).not.toMatch(/Status:/);
  });

  test('an impossible date fails fast too', () => {
    const run = runCli(['2026-02-30']);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/does not exist/);
    expect(run.stdout).not.toMatch(/Status:/);
  });
});

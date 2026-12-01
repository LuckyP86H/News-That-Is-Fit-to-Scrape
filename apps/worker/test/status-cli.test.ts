// `pnpm status` and `pnpm morning:check` validate their arguments before they
// open the database or connect to Temporal, so these runs need neither, and
// the morning check never reaches its notification. Mirrors
// edition-report-cli.test.ts.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const WORKER_DIR = fileURLToPath(new URL('..', import.meta.url));

function runCli(script: string, args: string[]) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: WORKER_DIR,
    encoding: 'utf8',
    timeout: 30_000,
    // A database path that cannot exist: a run that got past validation would fail, not read real data.
    env: { ...process.env, NEWSROOM_DB: '/nonexistent/newsroom-status-test.db' },
  });
}

describe('status CLI validation', () => {
  test.each([
    [['--days', '0'], /--days must be a whole number/],
    [['--days', '14', '--from', '2026-11-01'], /Give --from or --days, not both/],
    [['--from', '2026-11-30', '--to', '2026-11-01'], /is after --to/],
    [['--from', '2026-02-30'], /does not exist/],
    [['--colour'], /Unknown option/],
  ])('%j fails fast with a clear error', (args, message) => {
    const run = runCli('src/status.ts', args);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(message);
    expect(run.stderr).toMatch(/Usage: status/);
    expect(run.stdout).toBe('');
  });
});

describe('morning:check CLI validation', () => {
  test.each([
    [['--min-stories', 'ten'], /--min-stories must be a whole number/],
    [['--date', '2026-02-30'], /does not exist/],
    [['tomorrow'], /Unexpected argument/],
  ])('%j fails fast with a clear error', (args, message) => {
    const run = runCli('src/morning-check.ts', args);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(message);
    expect(run.stderr).toMatch(/Usage: morning:check/);
    expect(run.stdout).toBe('');
  });
});

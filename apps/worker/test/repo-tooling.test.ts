// Agent checkouts live under .claude/worktrees/ with their own biome.json and a
// full copy of the code. Repository-wide tools must not treat them as part of
// the project (row 14 of docs/recurring-errors.md).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const root = new URL('../../../', import.meta.url);

describe('repository tools ignore agent worktrees', () => {
  test('(2026-12-20 console and podcast worktrees: pnpm lint stopped on a nested biome root) biome skips .claude', () => {
    const biome = JSON.parse(readFileSync(new URL('biome.json', root), 'utf8')) as { files: { includes: string[] } };
    expect(biome.files.includes).toContain('!.claude/worktrees');
  });

  test('vitest only collects the project test folders', () => {
    const config = readFileSync(new URL('vitest.config.ts', root), 'utf8');
    expect(config).toContain("include: ['{apps,packages}/*/test/**/*.test.ts']");
  });
});

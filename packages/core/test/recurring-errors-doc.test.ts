// The record of recurring errors stays true to the code (2026-12-21 PR 70 review:
// row 6 still named `quoteSaysSomething` as a gate after the link check that used it
// was replaced). Every file and function a Gate cell names must exist: a file in the
// repository, a function or constant in non-test source.
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { expect, test } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;

function repoFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? repoFiles(path) : [path];
  });
}

test('every file and function a gate names still exists', () => {
  const topLevel = readdirSync(ROOT, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
  const files = [...topLevel, ...['apps', 'packages', 'config', 'evals', 'scripts', 'docs', 'ops'].flatMap(repoFiles)];
  const names = new Set(files.map((f) => basename(f)));
  const isTest = (f: string) => f.includes('/test/') || f.endsWith('.test.ts');
  const source = files
    .filter((f) => /\.(ts|tsx|cjs|mjs)$/.test(f) && !isTest(f))
    .map((f) => readFileSync(join(ROOT, f), 'utf8'))
    .join('\n');
  const record = readFileSync(join(ROOT, 'docs/recurring-errors.md'), 'utf8');
  const rows = record.split('\n').filter((line) => /^\| \d+ \|/.test(line));
  expect(rows.length).toBeGreaterThan(10);

  const missing: string[] = [];
  for (const row of rows) {
    const cells = row.split('|').map((c) => c.trim());
    const gate = cells.at(-2) ?? '';
    for (const [, quoted] of gate.matchAll(/`([^`]+)`/g)) {
      const name = (quoted as string).split(/[ (]/)[0] as string;
      if (/\.(ts|tsx|json|cjs|md)$/.test(name)) {
        // A path must be where the row says; a bare file name may be anywhere.
        const found = name.includes('/') ? files.some((f) => f === name || f.endsWith(`/${name}`)) : names.has(name);
        if (!found) missing.push(`row ${cells[1]}: file ${name}`);
      } else if (/^[A-Za-z_]\w{3,}$/.test(name) && !new RegExp(`\\b${name}\\b`).test(source)) {
        missing.push(`row ${cells[1]}: ${name}`);
      }
    }
  }
  expect(missing).toEqual([]);
});

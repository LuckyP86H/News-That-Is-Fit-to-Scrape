// Row 11 of docs/recurring-errors.md: the console says a fact differently
// from the CLIs. On 2026-12-20 the panel printed a retry time as
// `startsAt.slice(11, 16) + ' UTC'` while `edition:report` and `pnpm status`
// printed the same moment in the edition time zone through core `retryText`.
// The behavioural gate is test/temporal-progress.test.ts; this static gate
// stops the same shortcut from coming back anywhere in the console source:
// times are formatted in the edition time zone (or by core), never by slicing
// an ISO string and labelling it UTC.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const SCANNED = ['app', 'lib'];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(?:tsx?|mts|mjs|js)$/.test(name) ? [path] : [];
  });
}

/** Code lines only: block-comment, JSDoc and `//` lines are prose, not output. */
function codeLines(text: string): { line: number; code: string }[] {
  const out: { line: number; code: string }[] = [];
  let inBlock = false;
  text.split('\n').forEach((raw, i) => {
    let code = raw;
    if (inBlock) {
      const end = code.indexOf('*/');
      if (end === -1) return;
      code = code.slice(end + 2);
      inBlock = false;
    }
    code = code.replace(/\/\*.*?\*\//g, '');
    const open = code.indexOf('/*');
    if (open !== -1) {
      code = code.slice(0, open);
      inBlock = true;
    }
    code = code.replace(/(^|[^:])\/\/.*$/, '$1');
    if (code.trim() !== '') out.push({ line: i + 1, code });
  });
  return out;
}

const FORBIDDEN: [RegExp, string][] = [
  [/\.(?:slice|substring|substr)\(\s*11\s*,\s*16\s*\)/, 'slices HH:MM out of an ISO string (that clock is UTC)'],
  [/\.split\(\s*['"]T['"]\s*\)/, 'splits an ISO string to reach its UTC clock'],
  [/\.toISOString\(\)\s*\.\s*(?:slice|substring|substr)\(/, 'slices a UTC ISO string for a date or time'],
  [/\.getUTC\w*\(/, 'reads UTC clock fields; the CLIs show the edition time zone'],
  [/\butc\b/i, 'labels a time UTC; the CLIs show the edition time zone'],
];

function parityViolations(files: readonly string[]): string[] {
  const found: string[] = [];
  for (const file of files) {
    for (const { line, code } of codeLines(readFileSync(file, 'utf8'))) {
      for (const [pattern, why] of FORBIDDEN) {
        if (pattern.test(code)) found.push(`${relative(ROOT, file)}:${line} ${why}: ${code.trim()}`);
      }
    }
  }
  return found;
}

describe('(2026-12-20 real-app validation: the console showed the retry time in UTC, the CLIs in local time) static gate', () => {
  const files = SCANNED.flatMap((d) => sourceFiles(join(ROOT, d)));

  test('the scan covers the panel and the progress code', () => {
    const names = files.map((f) => relative(ROOT, f));
    expect(names).toContain(join('app', 'components', 'edition-panel.tsx'));
    expect(names).toContain(join('lib', 'temporal.ts'));
    expect(names).toContain(join('lib', 'progress.ts'));
  });

  test('no console source formats a time as an ISO slice or labels it UTC', () => {
    expect(parityViolations(files)).toEqual([]);
  });

  test('the comment stripper keeps code and drops prose', () => {
    const lines = codeLines(
      [
        '/**',
        ' * the panel once showed this in UTC',
        ' */',
        "const a = at.slice(11, 16); // ' UTC'",
        "const b = 'https://example.org/x'; /* UTC */ const c = ' UTC';",
      ].join('\n'),
    ).map((l) => l.code);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('.slice(11, 16)');
    expect(lines[0]).not.toContain('UTC');
    expect(lines[1]).toContain('https://example.org/x');
    expect(lines[1]).toContain("' UTC'");
  });
});

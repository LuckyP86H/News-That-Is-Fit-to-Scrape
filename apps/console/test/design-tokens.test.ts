// Automated design-system and WCAG contrast regression gates for the Cicada operator console.
// Guards Hallmark CSS layers, token discipline across all app TSX files, badge non-wrapping,
// and exact OKLCH -> linear sRGB -> WCAG relative luminance contrast in Light and Dark modes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const APP_DIR = join(ROOT, 'app');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

/** Code lines only: strips block comments (`/* ... *\/`, including JSX `{/* ... *\/}`) and `//` line comments. */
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

/** Extracts the body inside the balanced `{ ... }` block starting right after `anchor`. */
function extractBlock(css: string, anchor: RegExp): string {
  const match = anchor.exec(css);
  if (!match) throw new Error(`Missing CSS block matching ${anchor}`);
  const open = css.indexOf('{', match.index + match[0].length - 1);
  if (open === -1) throw new Error(`Missing opening brace for ${anchor}`);
  let depth = 1;
  let pos = open + 1;
  while (pos < css.length && depth > 0) {
    if (css[pos] === '{') depth++;
    else if (css[pos] === '}') depth--;
    pos++;
  }
  if (depth !== 0) throw new Error(`Unbalanced braces for ${anchor}`);
  return css.slice(open + 1, pos - 1);
}

interface Oklch {
  l: number;
  c: number;
  h: number;
}

function parseColorTokens(block: string): Record<string, Oklch> {
  const tokens: Record<string, Oklch> = {};
  const pattern = /--color-([\w-]+)\s*:\s*oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)\s*;/g;
  for (const [, name, lRaw, pct, cRaw, hRaw] of block.matchAll(pattern)) {
    if (!name || !lRaw || !cRaw || !hRaw) continue;
    const l = pct === '%' ? Number(lRaw) / 100 : Number(lRaw);
    tokens[name] = { l, c: Number(cRaw), h: Number(hRaw) };
  }
  return tokens;
}

/** Exact OKLCH -> OKLab -> LMS -> linear sRGB -> WCAG 2.x relative luminance. */
function oklchRelativeLuminance({ l, c, h }: Oklch): number {
  const hRad = (h * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const b = c * Math.sin(hRad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
  const r = clamp01(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3);
  const g = clamp01(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3);
  const bLin = clamp01(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3);

  return 0.2126 * r + 0.7152 * g + 0.0722 * bLin;
}

function contrastRatio(fg: Oklch, bg: Oklch): number {
  const y1 = oklchRelativeLuminance(fg);
  const y2 = oklchRelativeLuminance(bg);
  const [high, low] = y1 >= y2 ? [y1, y2] : [y2, y1];
  return (high + 0.05) / (low + 0.05);
}

const STOCK_TAILWIND_PALETTE =
  /\b(?:bg|text|border|ring|outline|from|to|via)-(?:zinc|slate|gray|neutral|stone|blue|indigo|violet|purple|green|emerald|red|rose|amber|yellow)-\d{2,3}\b/;
const FORBIDDEN_TRANSITIONS = /\btransition-(?:all|\[(?:width|height)\])/;
const FORBIDDEN_WEIGHTS = /\b(?:font-bold|font-\[700\])\b/;
const FORBIDDEN_PUNCTUATION = /[→←—]/;

describe('console CSS architecture and Hallmark stamp', () => {
  const globalsCss = readFileSync(join(APP_DIR, 'globals.css'), 'utf8');
  const baseCss = readFileSync(join(APP_DIR, 'base.css'), 'utf8');

  test('globals.css starts with the Hallmark stamp and defines @layer base', () => {
    const firstLine = globalsCss.split('\n')[0] ?? '';
    expect(firstLine).toMatch(/^\/\* Hallmark /);
    expect(globalsCss).toContain('@layer base');
  });

  test('base.css sets overflow-x: clip on html and body and defines :focus-visible', () => {
    const clean = baseCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...clean.matchAll(/([^{};@][^{};]*?)\{([^{}]*)\}/g)].map((m) => ({
      selector: m[1]?.trim() ?? '',
      body: m[2]?.trim() ?? '',
    }));
    const hasOverflowClip = (tag: 'html' | 'body'): boolean =>
      rules.some(
        ({ selector, body }) =>
          selector
            .split(',')
            .map((part) => part.trim())
            .includes(tag) && /\boverflow-x\s*:\s*clip\b/.test(body),
      );

    expect(hasOverflowClip('html')).toBe(true);
    expect(hasOverflowClip('body')).toBe(true);
    expect(clean).toMatch(/:focus-visible\s*\{[^}]*outline\s*:/);
  });
});

describe('console TSX design-system invariants', () => {
  const files = tsxFiles(APP_DIR);

  const scanViolations = (pattern: RegExp): string[] => {
    const hits: string[] = [];
    for (const file of files) {
      for (const { line, code } of codeLines(readFileSync(file, 'utf8'))) {
        if (pattern.test(code)) hits.push(`${relative(ROOT, file)}:${line}: ${code.trim()}`);
      }
    }
    return hits;
  };

  test('scans all app TSX pages and components', () => {
    const rel = files.map((f) => relative(ROOT, f));
    expect(rel).toContain(join('app', 'layout.tsx'));
    expect(rel).toContain(join('app', 'page.tsx'));
    expect(rel).toContain(join('app', 'editions', '[date]', 'page.tsx'));
    expect(rel).toContain(join('app', 'components', 'edition-panel.tsx'));
    expect(rel).toContain(join('app', 'components', 'deep-dive.tsx'));
    expect(rel).toContain(join('app', 'components', 'status-badge.tsx'));
  });

  test('Gate 74: zero stock Tailwind color palette classes in app TSX', () => {
    expect(scanViolations(STOCK_TAILWIND_PALETTE)).toEqual([]);
  });

  test('Gate 10a: zero transition-all, transition-[width], or transition-[height] in app TSX', () => {
    expect(scanViolations(FORBIDDEN_TRANSITIONS)).toEqual([]);
  });

  test('F19: zero font-bold (700) in app TSX so console stays on 3 weights (400/500/600)', () => {
    expect(scanViolations(FORBIDDEN_WEIGHTS)).toEqual([]);
  });

  test('Gates 19 & 63: zero glued arrows or em dashes in JSX code output (comments excluded)', () => {
    expect(scanViolations(FORBIDDEN_PUNCTUATION)).toEqual([]);
  });

  test('EditionStatusBadge and live edition stage pill include whitespace-nowrap for 375px viewports', () => {
    const statusBadge = readFileSync(join(APP_DIR, 'components', 'status-badge.tsx'), 'utf8');
    const editionPanel = readFileSync(join(APP_DIR, 'components', 'edition-panel.tsx'), 'utf8');

    const statusSpan = /<span\b[^>]*data-testid="edition-status"[^>]*>/.exec(statusBadge)?.[0] ?? '';
    expect(statusSpan).toContain('whitespace-nowrap');

    const stageSpan = /<span\b[^>]*data-testid="edition-stage"[^>]*>/.exec(editionPanel)?.[0] ?? '';
    expect(stageSpan).toContain('whitespace-nowrap');
  });
});

describe('console OKLCH token WCAG contrast gates', () => {
  const tokensCss = readFileSync(join(APP_DIR, 'tokens.css'), 'utf8');
  const lightBlock = extractBlock(tokensCss, /@theme\s+static\s*\{/);
  const darkMediaBlock = extractBlock(tokensCss, /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/);
  const darkRootBlock = extractBlock(darkMediaBlock, /:root\s*\{/);

  const lightTokens = parseColorTokens(lightBlock);
  const darkTokens = parseColorTokens(darkRootBlock);

  test('OKLCH WCAG math maps black/white to 21:1 and parses both Light and Dark token sets', () => {
    expect(contrastRatio({ l: 1, c: 0, h: 0 }, { l: 0, c: 0, h: 0 })).toBeCloseTo(21, 5);
    expect(Object.keys(lightTokens).length).toBeGreaterThanOrEqual(15);
    expect(Object.keys(darkTokens).length).toBeGreaterThanOrEqual(15);
  });

  describe.each([
    ['light', lightTokens],
    ['dark', darkTokens],
  ] as const)('%s mode OKLCH contrast', (_mode, palette) => {
    const token = (name: string): Oklch => {
      const value = palette[name];
      if (!value) throw new Error(`Missing --color-${name} in ${_mode} tokens`);
      return value;
    };

    const expectContrast = (fg: string, bg: string, minRatio: number) => {
      const ratio = contrastRatio(token(fg), token(bg));
      expect(ratio, `--color-${fg} on --color-${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(minRatio);
    };

    test('primary, secondary, muted, and accent text pass >= 4.5:1 on paper, paper-2, and paper-3', () => {
      for (const surface of ['paper', 'paper-2', 'paper-3']) {
        for (const text of ['ink', 'ink-2', 'muted', 'accent']) {
          expectContrast(text, surface, 4.5);
        }
      }
    });

    test('accent-ink on accent passes >= 4.5:1', () => {
      expectContrast('accent-ink', 'accent', 4.5);
    });

    test('semantic status text on status backgrounds passes >= 4.5:1', () => {
      expectContrast('status-ok', 'status-ok-bg', 4.5);
      expectContrast('status-warn', 'status-warn-bg', 4.5);
      expectContrast('status-err', 'status-err-bg', 4.5);
    });

    test('--color-focus passes >= 3:1 on paper and paper-2', () => {
      expectContrast('focus', 'paper', 3.0);
      expectContrast('focus', 'paper-2', 3.0);
    });
  });

  test('DESIGN.md console palette table stays in sync with apps/console/app/tokens.css (zero silent drift)', () => {
    const designMd = readFileSync(join(ROOT, '..', '..', 'DESIGN.md'), 'utf8');
    const consoleSection =
      /### Console Palette & Semantic Status Pairs[\s\S]*?(?=### Machined Elevation Tokens)/.exec(designMd)?.[0] ?? '';
    const rows = [
      ...consoleSection.matchAll(
        /^\|\s*`--color-([\w-]+)`\s*\|\s*`(oklch\([^)]+\))`\s*\|\s*`(oklch\([^)]+\))`\s*\|/gim,
      ),
    ];
    expect(rows.length).toBeGreaterThanOrEqual(20);

    const parseSingle = (expr: string): Oklch => {
      const m = /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)/i.exec(expr);
      if (!m) throw new Error(`Invalid oklch expression in DESIGN.md: ${expr}`);
      return { l: m[2] === '%' ? Number(m[1]) / 100 : Number(m[1]), c: Number(m[3]), h: Number(m[4]) };
    };

    for (const [, name, docLight, docDark] of rows) {
      if (!name || !docLight || !docDark) continue;
      expect(lightTokens[name], `DESIGN.md light --color-${name} must match tokens.css`).toEqual(parseSingle(docLight));
      expect(darkTokens[name], `DESIGN.md dark --color-${name} must match tokens.css`).toEqual(parseSingle(docDark));
    }
  });
});

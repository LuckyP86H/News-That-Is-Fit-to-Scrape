// Gates the reusable visual and motion principles in docs/design-and-motion-principles.md:
// every transition and animation is opted in under prefers-reduced-motion:no-preference,
// no card bounces on hover, no transition:all slips back in, callouts use flat rules,
// modal layering hides the mini-player, and console + pipeline figures share the system.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { APP_JS_SOURCE } from '../src/site/scripts.ts';
import { SITE_CSS_SOURCE } from '../src/site/styles.ts';

const ROOT = new URL('../../../', import.meta.url).pathname;

/** Splits SITE_CSS_SOURCE into rules inside prefers-reduced-motion:no-preference vs outside. */
function splitMotionBlocks(css: string): { guarded: string; unguarded: string } {
  const guarded: string[] = [];
  let unguarded = '';
  let i = 0;
  const marker = 'prefers-reduced-motion:no-preference';
  while (i < css.length) {
    const start = css.indexOf('@media', i);
    if (start === -1) {
      unguarded += css.slice(i);
      break;
    }
    const open = css.indexOf('{', start);
    if (open === -1) {
      unguarded += css.slice(i);
      break;
    }
    const prelude = css.slice(start, open);
    // Find matching closing brace for this @media block.
    let depth = 1;
    let pos = open + 1;
    while (pos < css.length && depth > 0) {
      if (css[pos] === '{') depth++;
      else if (css[pos] === '}') depth--;
      pos++;
    }
    if (prelude.includes(marker)) {
      unguarded += css.slice(i, start);
      guarded.push(css.slice(open + 1, pos - 1));
    } else {
      unguarded += css.slice(i, pos);
    }
    i = pos;
  }
  return { guarded: guarded.join('\n'), unguarded };
}

describe('visual and motion principles', () => {
  const { guarded, unguarded } = splitMotionBlocks(SITE_CSS_SOURCE);

  test('motion grammar tokens are defined once on :root', () => {
    for (const token of ['--ease:cubic-bezier(.22,1,.36,1)', '--t-fast:140ms', '--t-med:220ms', '--t-slow:300ms']) {
      expect(SITE_CSS_SOURCE).toContain(token);
    }
  });

  test('every transition and animation is guarded by prefers-reduced-motion:no-preference', () => {
    expect(guarded).toContain('transition');
    expect(guarded).toContain('animation');
    expect(unguarded).not.toMatch(/\btransition(?:-property|-duration)?\s*:/);
    expect(unguarded).not.toMatch(/\banimation(?:-name|-duration)?\s*:/);
  });

  test('no transition:all and no decorative card hover float', () => {
    expect(SITE_CSS_SOURCE).not.toMatch(/\btransition\s*:\s*all\b/);
    expect(SITE_CSS_SOURCE).not.toMatch(/transition-property\s*:\s*all\b/);
    // A shorthand with only duration/easing computes to transition:all; every
    // shorthand must name its properties inline.
    for (const [, value] of SITE_CSS_SOURCE.matchAll(/\btransition\s*:\s*([^;}]+)/g)) {
      expect(value).toMatch(/^(opacity|transform|color|background-color|border-color|box-shadow)\b/);
    }
    expect(SITE_CSS_SOURCE).not.toContain('transition-property:');
    expect(SITE_CSS_SOURCE).not.toMatch(/\.lead:hover[^{]*\{[^}]*translateY\(/);
    expect(SITE_CSS_SOURCE).not.toMatch(/\.feat:hover[^{]*\{[^}]*translateY\(/);
    expect(SITE_CSS_SOURCE).not.toMatch(/\.more \.row:hover[^{]*\{[^}]*translateY\(/);
  });

  test('keyframe animations touch only composited properties (opacity and transform)', () => {
    const keyframes = [...SITE_CSS_SOURCE.matchAll(/@keyframes\s+[\w-]+\{([\s\S]*?)\}\}/g)];
    expect(keyframes.length).toBeGreaterThanOrEqual(2);
    for (const [, body] of keyframes) {
      const props = [...(body ?? '').matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      for (const prop of props) {
        expect(['opacity', 'transform']).toContain(prop);
      }
    }
  });

  test('callouts and active transcript turns use crisp border-left rules, never curved inset shadows', () => {
    expect(SITE_CSS_SOURCE).not.toContain('inset 3px 0 var(--accent)');
    expect(SITE_CSS_SOURCE).toContain('.wt,.why{padding:12px 16px;border-left:3px solid var(--accent)');
    expect(SITE_CSS_SOURCE).toContain(
      '.scroll button[aria-current=true]{background:var(--wash);border-left-color:var(--accent)}',
    );
  });

  test('desktop lead stays top-aligned without middle gaps, paper theme harmonizes its accent, and sibling cards expand in place without stretching', () => {
    expect(SITE_CSS_SOURCE).not.toContain('align-content:end');
    expect(SITE_CSS_SOURCE).not.toContain('grid-template-rows:auto auto 1fr auto');
    expect(SITE_CSS_SOURCE).toContain('.top .lead>details:not([open])>summary{align-content:start}');
    expect(SITE_CSS_SOURCE).toContain('& .lead{--lead-c:var(--accent)}');
    expect(SITE_CSS_SOURCE).not.toContain('.top .s:has(details[open])');
    expect(SITE_CSS_SOURCE).not.toContain('.more .s:has(details[open])');
    expect(SITE_CSS_SOURCE).toContain('.top:has(.feat details[open]){align-items:start}');
    expect(SITE_CSS_SOURCE).toContain('.top:has(.lead details[open]){grid-template-columns:1fr 1fr}');
    expect(SITE_CSS_SOURCE).toContain(
      '.top .lead:has(details[open]){grid-column:1/-1;grid-row:auto;border-right:0;border-bottom:1px solid var(--line);padding-right:0}',
    );
    // Sticky day bar bleeds cleanly to --p on phone/tablet and sits flush with the card column on desktop.
    expect(SITE_CSS_SOURCE).toContain('margin:0 calc(var(--p) * -1);padding:4px var(--p)');
    expect(SITE_CSS_SOURCE).toContain('.dbar{margin-inline:-1px;padding-inline:1px}');
    // Both-languages mode also renders bilingual headlines in /archive.html rows.
    expect(SITE_CSS_SOURCE).toContain('& h4>span,& .tx,& .eds b>span{display:block}');
  });

  test('opening the player dialog hides the mini-player, sticky day bar watches the heading block, and language switches clear per-story alt toggles', () => {
    expect(SITE_CSS_SOURCE).toContain('body:has(.pp[open]) .mini{opacity:0;pointer-events:none;');
    expect(APP_JS_SOURCE).toContain("querySelectorAll('.day .dh')");
    expect(APP_JS_SOURCE).not.toContain('-102px');
    expect(APP_JS_SOURCE).toContain('offsetHeight');
    expect(APP_JS_SOURCE).toContain('rootMargin');
    expect(APP_JS_SOURCE).not.toContain("querySelectorAll('.day .dhead')");
    expect(APP_JS_SOURCE).toContain("querySelectorAll('.alt input')");
    expect(SITE_CSS_SOURCE).toContain('details[open]:has(.alt :checked) h4>span{display:block}');
    expect(SITE_CSS_SOURCE).not.toContain('.s:has(.alt :checked) h4>span');
  });

  test('pipeline figure and console align with shared tokens, Tailwind layers, and reduced-motion discipline', () => {
    const svg = readFileSync(join(ROOT, 'docs/overhaul-pipeline.svg'), 'utf8');
    for (const token of ['#f8f5ef', '#0b101d', '#8f4300', '#eab56c', 'prefers-color-scheme:dark']) {
      expect(svg).toContain(token);
    }
    const panel = readFileSync(join(ROOT, 'apps/console/app/components/edition-panel.tsx'), 'utf8');
    expect(panel).not.toContain('transition-all');
    expect(panel).not.toContain('transition-[width]');
    expect(panel).toContain('transition-transform');
    expect(panel).toContain('scaleX(');
    expect(panel).toContain('motion-reduce:transition-none');
    expect(panel).toContain('role="progressbar"');
    for (const file of [
      'apps/console/app/components/edition-panel.tsx',
      'apps/console/app/components/deep-dive.tsx',
      'apps/console/app/page.tsx',
      'apps/console/app/editions/[date]/page.tsx',
    ]) {
      const source = readFileSync(join(ROOT, file), 'utf8');
      expect(source).not.toContain('duration-150');
      expect(source).toContain('duration-[140ms]');
    }
    expect(svg).not.toContain('daily or Saturday weekly');
    expect(svg).not.toContain('Gemini TTS');
    expect(svg).toContain('MiniMax (both languages)');
    const consoleCss = readFileSync(join(ROOT, 'apps/console/app/globals.css'), 'utf8');
    expect(consoleCss).toContain('@layer base');
  });
});

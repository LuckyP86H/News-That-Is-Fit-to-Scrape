// Automated design-system regression gates for the Hallmark Ribbon broadsheet site.
// Encodes structural, color, typographic, and markup invariants so they stay enforced in `pnpm check`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  type PublishedEditionInput,
  type PublishedIndexEntry,
  renderPublishedArchiveHtml,
  renderPublishedEditionHtml,
  renderPublishedIndexHtml,
  SITE_ASSETS,
} from '../src/index.ts';
import { SITE_CSS_SOURCE } from '../src/site/styles.ts';
import { fixtureEpisode, fixtureStories } from './site-fixture.ts';

const DATE = '2026-11-27';
const stories = fixtureStories();
const episodes = { en: fixtureEpisode(DATE, 'en', stories), zh: fixtureEpisode(DATE, 'zh', stories) };
const edition: PublishedEditionInput = {
  date: DATE,
  stories,
  missingSources: ['qbitai'],
  episodes,
  previousDate: '2026-11-26',
  previousStoryCount: 16,
  nextDate: '2026-11-28',
};
const indexEntries: PublishedIndexEntry[] = [
  {
    date: DATE,
    storyCount: stories.length,
    missingSources: ['qbitai'],
    leadHeadlineEn: stories[0]?.headlineEn,
    leadHeadlineZh: stories[0]?.headlineZh,
  },
  {
    date: '2026-11-26',
    storyCount: 16,
    missingSources: [],
    leadHeadlineEn: 'Previous day lead headline',
    leadHeadlineZh: '前一天头条标题',
  },
];

/** Strips CSS block comments so regexes only inspect active selectors and declarations. */
function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Extracts top-level and nested declaration rules as `{ selector, body }` pairs. */
function cssRules(css: string): { selector: string; body: string }[] {
  const clean = stripCssComments(css);
  const rules: { selector: string; body: string }[] = [];
  const pattern = /([^{};@][^{};]*?)\{([^{}]*)\}/g;
  for (const match of clean.matchAll(pattern)) {
    const selector = match[1]?.trim() ?? '';
    const body = match[2]?.trim() ?? '';
    if (selector && body) rules.push({ selector, body });
  }
  return rules;
}

describe('site design-system regression gates', () => {
  const minifiedCss = String(SITE_ASSETS.css.body);
  const activeCss = stripCssComments(SITE_CSS_SOURCE);
  const rules = cssRules(SITE_CSS_SOURCE);

  test('minified stylesheet ships no process banners and stays self-contained', () => {
    expect(minifiedCss).not.toMatch(/Hallmark/);
    expect(minifiedCss).not.toMatch(/https?:\/\//i);
    expect(minifiedCss).not.toMatch(/@import\b/i);

    const urls = [...minifiedCss.matchAll(/url\(\s*([^)]*)\)/gi)];
    expect(urls.length).toBeGreaterThan(0);
    for (const [, rawTarget] of urls) {
      expect(rawTarget?.trim()).toMatch(/^["']?data:image\/svg\+xml,/i);
    }
  });

  test('Gate 34: overflow-x: clip is declared on both html and body', () => {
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
  });

  test('Gate 67: zero text-transform: uppercase anywhere in SITE_CSS_SOURCE', () => {
    expect(activeCss).not.toMatch(/text-transform\s*:\s*uppercase\b/i);
  });

  test('Gate 2a: zero retired purple-to-blue deck colors in SITE_CSS_SOURCE', () => {
    for (const retired of ['#1d2a5e', '#2a2459', '#4c2b52']) {
      expect(activeCss.toLowerCase()).not.toContain(retired);
    }
  });

  test('Gates 7a/7b: zero pure #000 or #fff standalone hex color literals in SITE_CSS_SOURCE', () => {
    const forbidden = new Set(['#000', '#0000', '#000000', '#000000ff', '#fff', '#ffff', '#ffffff', '#ffffffff']);
    const hexLiterals = [...activeCss.matchAll(/#[0-9a-f]{3,8}(?![0-9a-f])/gi)].map((m) => m[0].toLowerCase());
    expect(hexLiterals.length).toBeGreaterThan(0);
    expect(hexLiterals.filter((hex) => forbidden.has(hex))).toEqual([]);
  });

  test('Gate 62: .dd hidden state is scoped under .js and never hidden unconditionally at rest', () => {
    const ddRules = rules.filter(({ selector }) =>
      selector.split(',').some((part) => /(?:^|[\s>+~])\.dd(?=$|[\s.:>+~[])/.test(part.trim())),
    );
    expect(ddRules.length).toBeGreaterThan(0);

    const hidingRules = ddRules.filter(({ body }) =>
      /(?:opacity\s*:\s*0(?:\D|$)|display\s*:\s*none\b|visibility\s*:\s*hidden\b)/.test(body),
    );
    expect(hidingRules.length).toBeGreaterThan(0);
    for (const rule of hidingRules) {
      for (const selector of rule.selector.split(',')) {
        if (/(?:^|[\s>+~])\.dd(?=$|[\s.:>+~[])/.test(selector.trim())) {
          expect(selector).toMatch(/\.js\b/);
        }
      }
    }
  });

  test('Gate 49a: .tabs label keeps white-space: nowrap so CJK language tabs never wrap on mobile', () => {
    const tabsLabelHasNowrap = rules.some(
      ({ selector, body }) =>
        selector
          .split(',')
          .map((part) => part.trim())
          .includes('.tabs label') && /\bwhite-space\s*:\s*nowrap\b/.test(body),
    );
    expect(tabsLabelHasNowrap).toBe(true);
  });

  test('F19: SITE_CSS_SOURCE uses at most 3 numeric font-weight values (400, 500, 600)', () => {
    expect(activeCss).not.toMatch(/\bfont-weight\s*:\s*bold\b/i);

    const weights = new Set<string>();
    for (const [, weight] of activeCss.matchAll(/\bfont-weight\s*:\s*(\d{3})\b/g)) {
      if (weight) weights.add(weight);
    }
    for (const [, weight] of activeCss.matchAll(
      /\bfont\s*:\s*(?:(?:italic|oblique|normal|small-caps)\s+)*(\d{3})\b/g,
    )) {
      if (weight) weights.add(weight);
    }

    expect(weights.size).toBeGreaterThan(0);
    expect(weights.size).toBeLessThanOrEqual(3);
    expect([...weights].sort()).toEqual(['400', '500', '600']);
  });

  test('Gates 19, 54, 63: rendered front page, edition, and archive HTML drop eyebrow paragraphs, title em dashes, and Listen card mid dots', () => {
    const frontHtml = renderPublishedIndexHtml(indexEntries, edition);
    const editionHtml = renderPublishedEditionHtml(edition);
    const archiveHtml = renderPublishedArchiveHtml(indexEntries);

    for (const [label, html] of [
      ['front page', frontHtml],
      ['edition page', editionHtml],
      ['archive page', archiveHtml],
    ] as const) {
      expect(html, `${label} must not render eyebrow paragraphs`).not.toMatch(/<p\s+class="eyebrow"/i);

      const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(html);
      expect(titleMatch, `${label} must include a <title>`).not.toBeNull();
      expect(titleMatch?.[1], `${label} <title> must not contain em dashes`).not.toContain('—');
    }

    for (const [label, html] of [
      ['front page', frontHtml],
      ['edition page', editionHtml],
    ] as const) {
      const listenCards = [...html.matchAll(/<div class="lc"[\s\S]*?<\/div>/g)].map((m) => m[0]);
      expect(listenCards.length, `${label} should render Listen cards`).toBeGreaterThan(0);
      for (const card of listenCards) {
        expect(card, `${label} .lc markup must not contain middle dots`).not.toContain('·');
      }
    }
  });

  test('DESIGN.md site token tables stay in sync with SITE_CSS_SOURCE (zero silent drift)', () => {
    const designMd = readFileSync(join(import.meta.dirname, '..', '..', '..', 'DESIGN.md'), 'utf8');

    const rootPairs = new Map<string, [string, string]>();
    for (const [, name, lightHex, darkHex] of SITE_CSS_SOURCE.matchAll(
      /--([\w-]+):light-dark\((#[0-9a-f]{3,8}),(#[0-9a-f]{3,8})\)/gi,
    )) {
      if (name && lightHex && darkHex) rootPairs.set(name, [lightHex.toLowerCase(), darkHex.toLowerCase()]);
    }
    const paperBlock = /:root\[data-theme=paper\]\{\n {2}color-scheme:light;\n([\s\S]*?)\n\}/.exec(
      SITE_CSS_SOURCE,
    )?.[1];
    expect(paperBlock, 'SITE_CSS_SOURCE must keep :root[data-theme=paper] block').toBeTruthy();
    const paperTokens = new Map<string, string>();
    for (const [, name, hex] of (paperBlock ?? '').matchAll(/--([\w-]+):(#[0-9a-f]{3,8})/gi)) {
      if (name && hex) paperTokens.set(name, hex.toLowerCase());
    }

    const sitePaletteSection =
      /### Site Color Palette[\s\S]*?(?=### Site Machined Studio Audio Deck)/.exec(designMd)?.[0] ?? '';
    const paletteRows = [
      ...sitePaletteSection.matchAll(
        /^\|\s*`--([\w-]+)`\s*\|\s*`(#[0-9a-f]{3,8})`\s*\|\s*`(#[0-9a-f]{3,8})`[^|]*\|\s*`(#[0-9a-f]{3,8})`\s*\|/gim,
      ),
    ];
    expect(paletteRows.length).toBeGreaterThanOrEqual(14);
    for (const [, name, docLight, docPaper, docDark] of paletteRows) {
      if (!name || !docLight || !docPaper || !docDark) continue;
      expect(rootPairs.get(name), `DESIGN.md --${name} light/dark must match styles.ts`).toEqual([
        docLight.toLowerCase(),
        docDark.toLowerCase(),
      ]);
      const expectedPaper = paperTokens.get(name) ?? rootPairs.get(name)?.[0];
      expect(expectedPaper, `DESIGN.md --${name} reading hex must match styles.ts`).toBe(docPaper.toLowerCase());
    }

    const topicSection = /### Site Topic Ink Pairs[\s\S]*?(?=### Console Palette)/.exec(designMd)?.[0] ?? '';
    const topicRows = [
      ...topicSection.matchAll(/^\|\s*`--(cat-[\w-]+)`\s*\|\s*`(#[0-9a-f]{3,8})`\s*\|\s*`(#[0-9a-f]{3,8})`\s*\|/gim),
    ];
    expect(topicRows.length).toBe(7);
    for (const [, name, docLight, docDark] of topicRows) {
      if (!name || !docLight || !docDark) continue;
      expect(rootPairs.get(name), `DESIGN.md --${name} must match styles.ts`).toEqual([
        docLight.toLowerCase(),
        docDark.toLowerCase(),
      ]);
    }
  });
});

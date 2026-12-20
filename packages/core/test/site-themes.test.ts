// The three themes (light, reading, dark) must stay readable: WCAG AA, 4.5:1,
// for every text colour on every surface it is drawn on.
import { describe, expect, test } from 'vitest';
import { SITE_CSS_SOURCE } from '../src/site/styles.ts';

const channel = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

function luminance(hex: string): number {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex;
  const [r, g, b] = [1, 3, 5].map((i) => channel(Number.parseInt(full.slice(i, i + 2), 16) / 255));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

const ratio = (a: string, b: string): number => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
};

const pairs = [...SITE_CSS_SOURCE.matchAll(/--([\w-]+):light-dark\((#\w+),(#\w+)\)/g)];
const light = Object.fromEntries(pairs.map((m) => [m[1], m[2] as string]));
const dark = Object.fromEntries(pairs.map((m) => [m[1], m[3] as string]));
const paperBlock = /\{\n {2}color-scheme:light;\n([\s\S]*?)\n\}/.exec(SITE_CSS_SOURCE)?.[1] ?? '';
const paper = {
  ...light,
  ...Object.fromEntries([...paperBlock.matchAll(/--([\w-]+):(#\w+)/g)].map((m) => [m[1], m[2] as string])),
};
/** The listen card and mini player: their own palette, the same in light and dark, warmer in reading. */
function deckOf(block: string) {
  const token = (name: string) => new RegExp(`--deck-${name}:(#\\w+)`).exec(block)?.[1] ?? '';
  const gradient = /--deck:linear-gradient\(([^;]*)\);/.exec(block)?.[1] ?? '';
  return {
    ink: token('ink'),
    muted: token('muted'),
    surfaces: [token('solid'), ...[...gradient.matchAll(/#\w{6}/g)].map((m) => m[0])],
  };
}
const topics = [...SITE_CSS_SOURCE.matchAll(/\[data-c=\w+\]\{--cat:light-dark\((#\w+),(#\w+)\)\}/g)];

describe.each([
  ['light', light, 1, deckOf(SITE_CSS_SOURCE)],
  ['reading', paper, 1, deckOf(paperBlock)],
  ['dark', dark, 2, deckOf(SITE_CSS_SOURCE)],
] as const)('%s theme contrast', (_name, theme, side, deck) => {
  const colour = (token: string): string => {
    const value = theme[token];
    if (!value) throw new Error(`No colour --${token}`);
    return value;
  };
  const check = (text: string, surface: string, label: string) =>
    expect(ratio(text, surface), `${label}: ${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);

  test('text, links and warnings on every surface', () => {
    // raised: cards and the selected tab; sunk: count badges, chips, inactive tabs.
    for (const surface of ['bg', 'surface', 'raised', 'sunk']) {
      for (const text of ['ink', 'text', 'muted', 'accent', 'warn']) {
        check(colour(text), colour(surface), `${text}/${surface}`);
      }
    }
    for (const text of ['ink', 'text', 'accent']) check(colour(text), colour('wash'), `${text}/wash`);
    check(colour('on-accent'), colour('accent'), 'on-accent/accent');
  });

  test('topic names', () => {
    expect(topics.length).toBe(7);
    for (const topic of topics) {
      for (const surface of ['bg', 'raised']) check(topic[side] as string, colour(surface), `topic/${surface}`);
    }
  });

  test('the listen card and mini player, on every stop of their background', () => {
    expect(deck.surfaces.length).toBe(4);
    for (const surface of deck.surfaces) {
      check(deck.ink, surface, 'deck-ink');
      check(deck.muted, surface, 'deck-muted');
    }
  });
});

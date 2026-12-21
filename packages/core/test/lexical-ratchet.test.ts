// (recurring error 17) A miss is fixed with another word list. Word lists and
// regexes that read meaning out of model text (is this a name, which story does
// this sentence mean, does this summary admit it had no material) grew after
// every review round and still missed the next unfamiliar input
// (docs/agent-reliability.md). They may shrink; they may not grow. A miss goes
// into an eval case and gets a structural fix: an ID, an enum or a schema field
// the model fills, checked by lookup, with meaning left to the model checker.
// Raising a pin below needs a reason recorded in docs/recurring-errors.md row 17.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** Top-level constants that are word lists or patterns, with the size of their source. */
function lexicalLists(source: string): [name: string, chars: number][] {
  const out: [string, number][] = [];
  for (const m of source.matchAll(/^(?:export )?const ([A-Z][A-Z0-9_]*)\b[\s\S]*?;[ \t]*$/gm)) {
    const text = m[0];
    if (/\]\s*as const;\s*$/.test(text)) continue; // an enum for a schema: the structural alternative itself
    const strings = (text.match(/'[^'\n]*'|"[^"\n]*"/g) ?? []).length;
    const pattern = /new Set\(|new RegExp\(|[=:,[(]\s*\/(?![/*])/.test(text);
    if (pattern || (/=\s*\[/.test(text) && strings >= 3)) out.push([m[1] as string, text.length]);
  }
  return out;
}

/** The lists each file may have, and the most source they may take together. */
const PINNED: Record<string, { lists: string[]; chars: number }> = {
  'podcast-flow.ts': {
    lists: [
      'STORY_ID_REF',
      'LEAD_EN',
      'LEAD_ZH',
      'ALL_STORIES_EN',
      'LINK_EN',
      'ALL_STORIES_ZH',
      'LINK_ZH',
      'BRIDGE_EN',
      'BRIDGE_ZH',
      'ANNOUNCE_EN',
      'ANNOUNCE_ZH',
      'ENGLISH_GRAMMAR',
      'NAME_EN',
      'NAME_ZH',
      'NOT_NAMES_EN',
      'NOT_NAMES_ZH',
      'TOMORROW',
      'NEXT_WEEK',
      'VISUAL',
      'FUNCTION_WORDS',
    ],
    chars: 3868,
  },
  'podcast-guards.ts': {
    lists: ['COMMON_BANNED', 'INVENTED_LIFE', 'BANNED', 'UNCONTRACTED', 'PLAIN_OPENERS'],
    chars: 5143,
  },
  'summary.ts': {
    lists: [
      'CLAIM_FRAMING',
      'NO_MISMATCH',
      'NOT_STATED_SOURCE',
      'NON_MODEL_PREFIXES',
      'VERSIONED_ID_PATTERN',
      'SOURCE_FRAMING',
      'QUOTED_FRAGMENT',
      'CLAIM_STOPWORDS',
      'SOURCE_MATERIAL_PATTERNS',
      'EMPTY_HEADLINE_PATTERNS',
      'EN_WORD',
      'ZH_CHAR',
      'ALLOWED_TITLE_EXPANSIONS',
    ],
    chars: 3224,
  },
  'names.ts': { lists: ['TRANSLITERATIONS', 'HAN', 'RULES'], chars: 560 },
  'vocabulary.ts': { lists: ['PLACEHOLDER', 'SOURCE_TALK', 'PROMPT_WORDS'], chars: 512 },
  'podcast-material.ts': { lists: ['NO_CONTENT'], chars: 430 },
  'news.ts': {
    lists: ['TRACKING_PARAMS', 'STOPWORDS', 'HAN', 'HAN_GLOBAL', 'HAN_RUN', 'TRUNCATED_EXCERPT_END'],
    chars: 512,
  },
};

describe('(recurring error 17) a review miss is not fixed with another word list', () => {
  test.each(Object.keys(PINNED))('%s: no new list, and no list grows', (file) => {
    const found = lexicalLists(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'));
    const pin = PINNED[file] as { lists: string[]; chars: number };
    expect(found.map(([name]) => name)).toEqual(pin.lists);
    expect(found.reduce((n, [, chars]) => n + chars, 0)).toBeLessThanOrEqual(pin.chars);
  });

  test('the link check reads no names: the old name and quote heuristics are gone', () => {
    const flow = readFileSync(new URL('../src/podcast-flow.ts', import.meta.url), 'utf8');
    for (const gone of ['ABSTRACT_QUOTES', 'quoteSaysSomething', 'GENERIC_NAMES', 'subjectTokens', 'nameMatcher']) {
      expect(flow).not.toContain(gone);
    }
  });
});

// Product and company names stay in their own spelling in Chinese text. The
// writer is told so; this undoes the transliterations a model still produces,
// without a second model call and without ever dropping a story. Pure.

/**
 * Only sound-alike spellings that mean nothing else. Frozen: a new spelling is a
 * miss to fix structurally, not an entry to add (docs/agent-reliability.md).
 */
const TRANSLITERATIONS: readonly (readonly [name: string, spellings: string])[] = [
  ['Claude', '克劳德|克洛德'],
  ['Gemini', '杰米尼|杰米奈'],
  ['Mistral', '米斯特拉尔'],
  ['Anthropic', '安索罗匹克|安思罗匹克|安瑟罗匹克'],
];

const HAN = /\p{Script=Han}/u;

/** A transliteration followed by "·" is part of a person's name (克劳德·香农), and stays. */
const RULES = TRANSLITERATIONS.map(([name, spellings]) => ({
  name,
  // "Claude（克劳德）" and "克劳德（Claude）" say it twice: keep the name alone.
  doubled: new RegExp(
    `${name}\\s*[（(]\\s*(?:${spellings})\\s*[）)]|(?:${spellings})\\s*[（(]\\s*${name}\\s*[）)]`,
    'g',
  ),
  alone: new RegExp(`(?:${spellings})(?![·•‧])`, 'g'),
}));

export function restoreNames(text: string): string {
  return RULES.reduce((out, { name, doubled, alone }) => {
    const spaced = (match: string, at: number, whole: string): string => {
      const before = HAN.test(whole.charAt(at - 1)) ? ' ' : '';
      const after = HAN.test(whole.charAt(at + match.length)) ? ' ' : '';
      return `${before}${name}${after}`;
    };
    return out.replace(doubled, spaced).replace(alone, spaced);
  }, text);
}

/** The Chinese fields of a summary with names restored. */
export function withNamesRestored<T extends { headlineZh: string; summaryZh: string; whyZh?: string }>(summary: T): T {
  return {
    ...summary,
    headlineZh: restoreNames(summary.headlineZh),
    summaryZh: restoreNames(summary.summaryZh),
    ...(summary.whyZh === undefined ? {} : { whyZh: restoreNames(summary.whyZh) }),
  };
}

// Deterministic number checks and context grounding for news summaries.
// Numeric *value* existence (e.g. "1 million" for 133万, "84M" for 8.4亿, or
// an invented year) is a closed numeric grammar and stays a hard deterministic
// gate. Qualifier/bound equivalence ("up to 2,200" vs 最高可达 2200, "over 30"
// vs plain 30) is semantic across languages, so code extracts verbatim
// side-by-side snippets for the model fact-checker instead of enumerating
// natural-language bound phrases in regexes.
import {
  findMentionIndex,
  normalizeNumberText,
  numberContextLines,
  numberMentions,
  sameNumber,
} from './podcast-numbers.ts';

type SummaryFields = {
  headlineEn: string;
  summaryEn: string;
  headlineZh: string;
  summaryZh: string;
  whyEn?: string;
  whyZh?: string;
};

/**
 * Small counts are often the writer's own ("two companies", 三家), so only
 * figures above this must appear in a source.
 */
const SMALL = 10;

/** Bare Chinese magnitudes the digit parser cannot read: 万星 is 10,000 stars, 百亿 is ten billion, 千余位 is 1,000+. */
export const MAGNITUDES: Record<string, number> = {
  百: 1e2,
  千: 1e3,
  万: 1e4,
  十万: 1e5,
  百万: 1e6,
  千万: 1e7,
  亿: 1e8,
  十亿: 1e9,
  百亿: 1e10,
  千亿: 1e11,
  万亿: 1e12,
};
const BARE_SCALE_IDIOMS = ['百家争鸣', '千人一面', '百人斩', '千军万马', '百战百胜', '千锤百炼'];

export function bareMagnitudes(text: string): number[] {
  let clean = text;
  for (const idiom of BARE_SCALE_IDIOMS) clean = clean.replaceAll(idiom, ' '.repeat(idiom.length));
  const large = [...clean.matchAll(/(?<![\d.,零〇一二两三四五六七八九十百千万亿])(十|百|千|万)?(万|亿)/gu)].map(
    (m) => MAGNITUDES[`${m[1] ?? ''}${m[2]}`] ?? 0,
  );
  // Bare 百/千 used as real counts ("千位", "千余位", "百余家", "近千", "破百"),
  // excluding vague prefixes ("几百", "数千", "上千"), idioms ("百家争鸣",
  // "千人一面", "百度", "百科", "千问"), and distances/ages ("近千里", "千金").
  const hundredOrThousand = [
    ...clean.matchAll(
      /(?<![\d.,零〇一二两三四五六七八九十百千万亿几数上成])(?:(百|千)(?=[余多位家名个次人元])|(?<=[超近过逾破达])(百|千)(?![万亿问度川科里金年岁尺丈]))/gu,
    ),
  ].map((m) => MAGNITUDES[m[1] ?? m[2] ?? ''] ?? 0);
  return [...large, ...hundredOrThousand];
}

/** A month or day of a date (12 月 31 日), which sources often write as a word ("December"). */
const isDatePart = (text: string, at: number, mention: string, value: number) => {
  const after = text.slice(at + mention.length, at + mention.length + 2).trim();
  return (/^月/.test(after) && value <= 12) || (/^[日号]/.test(after) && value <= 31);
};

const SCALE_PATTERNS: readonly (readonly [RegExp, number])[] = [
  [/(?:\btrillions?\b|万亿)/i, 1e12],
  [/千亿/, 1e11],
  [/百亿/, 1e10],
  // `(?<![A-Za-z])bn`, not `\bbn`: the attached "$1.2bn" has no word boundary before "bn".
  [/(?:\bbillions?\b|(?<![A-Za-z])bn\b|十亿)/i, 1e9],
  [/亿/, 1e8],
  [/千万/, 1e7],
  [/(?:\bmillions?\b|百万)/i, 1e6],
  [/十万/, 1e5],
  [/万/, 1e4],
  [/(?:\bthousands?\b|千)/i, 1e3],
  [/百/, 1e2],
  [/(?<=\d)\s*[tT]\b/, 1e12],
  [/(?<=\d)\s*[bB]\b/, 1e9],
  [/(?<=\d)\s*[mM]\b/, 1e6],
  [/(?<=\d)\s*[kK]\b/, 1e3],
];

/** A Chinese compound figure (`1亿4577万`): its last written unit is 万, whatever its leading 亿. */
const ZH_COMPOUND = /\d+\s*亿\s*(?:零\s*)?(\d{1,4})\s*万/;

function writtenQuanta(text: string): { unitUlp: number; coarsestUlp: number } {
  const compound = ZH_COMPOUND.exec(text);
  if (compound) {
    const trailingZeros = compound[1]?.match(/0+$/)?.[0].length ?? 0;
    return { unitUlp: 1e4, coarsestUlp: 1e4 * 10 ** trailingZeros };
  }
  let scale = 1;
  for (const [re, mult] of SCALE_PATTERNS) {
    if (re.test(text)) {
      scale = mult;
      break;
    }
  }
  const digits = /\d[\d,]*(?:\.(\d+))?/.exec(text);
  if (!digits) return { unitUlp: scale, coarsestUlp: scale };
  const frac = digits[1];
  if (frac && frac.length > 0) {
    const ulp = scale * 10 ** -frac.length;
    return { unitUlp: ulp, coarsestUlp: ulp };
  }
  const intDigits = digits[0].replaceAll(',', '');
  const trailingZeros = intDigits.match(/0+$/)?.[0].length ?? 0;
  return { unitUlp: scale, coarsestUlp: scale * 10 ** trailingZeros };
}

/** A four-digit calendar year as written (`2027`, never `2,027`): a different year is never a rounding. */
const isYearShaped = (n: { value: number; text: string }): boolean =>
  /^\d{4}$/.test(n.text.trim()) && n.value >= 1900 && n.value <= 2100;

/** Significant digits as written: `2,700` → 2, `3,000` → 1, `14.6 million` → 3, `1450 万` → 3. */
function writtenSignificantDigits(text: string): number {
  const written = /\d[\d,]*(?:\.\d+)?/.exec(text)?.[0].replaceAll(',', '') ?? '';
  const [whole = '', fraction = ''] = written.split('.');
  if (fraction) return `${whole}${fraction}`.replace(/^0+/, '').length;
  return whole.replace(/^0+/, '').replace(/0+$/, '').length;
}

/**
 * Exact numeric equality OR scale-aware journalistic rounding from a higher-precision
 * source figure to a coarser summary figure within 5% relative error (e.g.
 * `14,577,554` -> `"1450 万"` / `"14.6 million"` / `"14 million"`, `100,327` -> `"10 万"` /
 * `"100 thousand"`, `51.48%` -> `"51.5%"`, `2,736` -> `"2,700"`). Proposal 2.4.4: integer
 * quantities from 1,000 may be rounded when the summary keeps at least two significant
 * figures. Rejects calendar years (`2027` -> `2020`), small counts (`31` -> `30`,
 * `876` -> `880`), one-figure roundings below 10,000 (`2,736` -> `3,000`), coarser-to-finer
 * fabrications (`$400M` -> `$410M`), and >5% distortions (`133万` -> `"1 million"`).
 */
export function matchesSummaryNumber(
  claim: { value: number; text: string },
  source: { value: number; text: string },
): boolean {
  if (sameNumber(claim.value, source.value)) return true;
  if (claim.value <= 0 || source.value <= 0) return false;
  if (Math.abs(claim.value - source.value) / source.value > 0.05) return false;

  const srcQ = writtenQuanta(source.text);
  // Integer quantities below 10,000 round only from 1,000, never as a year, and only to two or more significant figures.
  if (
    srcQ.coarsestUlp >= 1 &&
    source.value < 10_000 &&
    (source.value < 1_000 || isYearShaped(source) || isYearShaped(claim) || writtenSignificantDigits(claim.text) < 2)
  ) {
    return false;
  }

  const claimQ = writtenQuanta(claim.text);
  for (const q of new Set([claimQ.unitUlp, claimQ.coarsestUlp])) {
    if (q <= srcQ.coarsestUlp) continue;
    const rounded = Math.round(source.value / q) * q;
    const floored = Math.floor(source.value / q) * q;
    if (sameNumber(claim.value, rounded) || sameNumber(claim.value, floored)) return true;
  }
  return false;
}

/**
 * Deterministic numeric value check for a summary: flags any claimed figure
 * above SMALL that no source states (in any language, scale, or valid rounding).
 */
export function summaryNumberProblems(
  summary: SummaryFields,
  sources: readonly { title: string; excerpt: string }[],
): string[] {
  const sourceTexts = sources.flatMap((s) => [s.title, s.excerpt]);
  const allowed: { value: number; text: string }[] = [
    ...sourceTexts.flatMap((text) =>
      numberMentions(normalizeNumberText(text)).map((m) => ({ value: m.value, text: m.text })),
    ),
    ...sourceTexts.flatMap((text) => bareMagnitudes(text).map((v) => ({ value: v, text: String(v) }))),
  ];
  const problems: string[] = [];
  const fields = [
    summary.headlineEn,
    summary.summaryEn,
    summary.whyEn ?? '',
    summary.headlineZh,
    summary.summaryZh,
    summary.whyZh ?? '',
  ];
  for (const raw of fields) {
    if (!raw) continue;
    const text = normalizeNumberText(raw);
    const taken = new Set<number>();
    for (const m of numberMentions(text)) {
      const at = findMentionIndex(text, m.text, taken);
      if (!m.claim) continue;
      if (
        m.value > SMALL &&
        !allowed.some((src) => matchesSummaryNumber({ value: m.value, text: m.text }, src)) &&
        !(at >= 0 && isDatePart(text, at, m.text, m.value))
      ) {
        problems.push(
          `"${m.text}" is not a figure any source states. Use the sources' own figure, or leave the number out.`,
        );
      }
    }
  }
  return [...new Set(problems)];
}

/**
 * Side-by-side summary vs. source snippets for every claimed number in the
 * summary, injected into the fact-check prompt so even lightweight local models
 * verify qualifiers, bounds, and direction directly against the exact source
 * wording.
 */
export function summaryNumberContexts(
  summary: SummaryFields,
  sources: readonly { title: string; excerpt: string }[],
): string[] {
  return numberContextLines(
    [
      { label: 'Headline (EN)', text: summary.headlineEn },
      { label: 'Summary (EN)', text: summary.summaryEn },
      ...(summary.whyEn ? [{ label: 'Why (EN)', text: summary.whyEn }] : []),
      { label: 'Headline (ZH)', text: summary.headlineZh },
      { label: 'Summary (ZH)', text: summary.summaryZh },
      ...(summary.whyZh ? [{ label: 'Why (ZH)', text: summary.whyZh }] : []),
    ],
    sources.flatMap((s) => [s.title, s.excerpt]),
    matchesSummaryNumber,
  );
}

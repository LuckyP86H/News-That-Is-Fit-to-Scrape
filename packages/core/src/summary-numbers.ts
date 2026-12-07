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
const MAGNITUDES: Record<string, number> = {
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

function bareMagnitudes(text: string): number[] {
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

/**
 * Deterministic numeric value check for a summary: flags any claimed figure
 * above SMALL that no source states (in any language or scale).
 */
export function summaryNumberProblems(
  summary: SummaryFields,
  sources: readonly { title: string; excerpt: string }[],
): string[] {
  const sourceTexts = sources.flatMap((s) => [s.title, s.excerpt]);
  const allowed = [
    ...sourceTexts.flatMap((text) => numberMentions(text).map((m) => m.value)),
    ...sourceTexts.flatMap(bareMagnitudes),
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
        !allowed.some((v) => sameNumber(v, m.value)) &&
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
  );
}

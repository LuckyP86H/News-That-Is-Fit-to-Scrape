// The free number check for news summaries, run before the paid model check.
// Dec 1, 2026: a summary said "over 30 teams" for a source's "30 支队伍", and an
// earlier one said "1 million" for 133万. Both reached the model check, cost a
// rewrite, and the story was dropped. The podcast script has had the same guard
// since #51; this applies it to summaries, against the story's own sources.
import { boundDirection, hedgeSpanAt } from './podcast-guards.ts';
import { numberMentions, sameNumber } from './podcast-numbers.ts';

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

/**
 * Qualifiers that make a figure a bound, and so change what it claims: "over 30"
 * is not 30. Approximations ("about", 约) only soften an exact figure, so adding
 * one is not a fault. "Over" before a span of time means "during": "over four days".
 */
const BOUND =
  /^(?:over|more than|less than|fewer than|under|below|beneath|above|beyond|exceeding|up to|down to|at least|at most|no more than|no less than|no fewer than|not more than|not less than|not fewer than|as many as|as much as|as low as|as high as|as few as|as little as|upwards of|just over|just under|well over|well under|sub-|capped at|(?:a )?(?:maximum|max|minimum|min)(?: of)?|(?:cap|limit|threshold) of|threshold|limit|cap|ceiling|floor|maximum|minimum|max|min|<|>|≤|≥|最低可达|最高仅|最高可达|最高可实现|最高达|最高|最多|至多|高达|可达|不超过|不高于|不大于|不少于|不低于|不小于|不到|不足|低于|少于|小于|未满|超过|超|逾|高于|大于|多于|至少|起码|最少|最低|多达|突破|多|余|以上|以下|以内|开外|出头|起|上限|下限|门槛|阈值|红线|限额|or more|or less|or fewer|or higher|or lower|plus|\+)$/i;
const DURATION_AFTER = /^\s*(?:seconds?|days?|weeks?|months?|years?|hours?|minutes?|decades?)\b/i;

/** Bare Chinese magnitudes the digit parser cannot read: 万星 is 10,000 stars, 百亿 is ten billion. */
const MAGNITUDES: Record<string, number> = {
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
function bareMagnitudes(text: string): number[] {
  return [...text.matchAll(/(?<![\d.,零〇一二两三四五六七八九十百千万亿])(十|百|千|万)?(万|亿)/gu)].map(
    (m) => MAGNITUDES[`${m[1] ?? ''}${m[2]}`] ?? 0,
  );
}

/** A month or day of a date (12 月 31 日), which sources often write as a word ("December"). */
const isDatePart = (text: string, at: number, mention: string, value: number) => {
  const after = text.slice(at + mention.length, at + mention.length + 2).trim();
  return (/^月/.test(after) && value <= 12) || (/^[日号]/.test(after) && value <= 31);
};

/** How each number appears in the sources: always with a qualifier, always plainly, or both. */
function sourceWording(texts: readonly string[]) {
  const hedged = new Map<number, { hedge: string; stated: string }>();
  const plain = new Set<number>();
  for (const text of texts) {
    const taken = new Set<number>();
    for (const m of numberMentions(text)) {
      const span = hedgeSpanAt(text, m.text, taken);
      if (!m.claim) continue;
      if (span?.hedge) {
        if (!hedged.has(m.value)) hedged.set(m.value, { hedge: span.hedge, stated: span.phrase });
      } else plain.add(m.value);
    }
  }
  const find = <T>(map: Map<number, T> | Set<number>, value: number) =>
    [...map.keys()].some((v) => sameNumber(v, value));
  return {
    values: [...hedged.keys(), ...plain, ...texts.flatMap(bareMagnitudes)],
    /** Stated only with a qualifier ("nearly 140"): the summary must keep one, pointing the same way. */
    hedgedOnly: (value: number) =>
      find(plain, value) ? undefined : [...hedged].find(([v]) => sameNumber(v, value))?.[1],
    /** Stated only plainly ("30 支队伍"): the summary must not add one. */
    plainOnly: (value: number) => find(plain, value) && !find(hedged, value),
  };
}

/**
 * Problems with the numbers of a summary, judged against its sources' titles and
 * excerpts: a figure no source states, a qualifier added to a plain figure, or a
 * qualifier dropped from an approximate one. Each problem says what to write
 * instead, because it becomes the rewrite's feedback.
 */
export function summaryNumberProblems(
  summary: SummaryFields,
  sources: readonly { title: string; excerpt: string }[],
): string[] {
  const wording = sourceWording(sources.flatMap((s) => [s.title, s.excerpt]));
  const problems: string[] = [];
  const fields = [
    summary.headlineEn,
    summary.summaryEn,
    summary.whyEn ?? '',
    summary.headlineZh,
    summary.summaryZh,
    summary.whyZh ?? '',
  ];
  for (const text of fields) {
    if (!text) continue;
    const taken = new Set<number>();
    for (const m of numberMentions(text)) {
      const span = hedgeSpanAt(text, m.text, taken);
      if (!m.claim) continue;
      const at = span?.at ?? -1;
      if (
        m.value > SMALL &&
        !wording.values.some((v) => sameNumber(v, m.value)) &&
        !(at >= 0 && isDatePart(text, at, m.text, m.value))
      ) {
        problems.push(
          `"${m.text}" is not a figure any source states. Use the sources' own figure, or leave the number out.`,
        );
        continue;
      }
      const hedge = span?.hedge;
      const stated = wording.hedgedOnly(m.value);
      if (stated && !hedge) {
        problems.push(`"${m.text}" drops the qualifier: the sources say "${stated.stated}". Keep the qualifier.`);
      } else if (stated && hedge) {
        const saidDirection = boundDirection(hedge);
        const statedDirection = boundDirection(stated.hedge);
        if (saidDirection && statedDirection && saidDirection !== statedDirection) {
          problems.push(
            `"${span.phrase}" reverses the sources' qualifier "${stated.stated}". Match the sources' wording.`,
          );
        }
      } else if (
        hedge &&
        BOUND.test(hedge) &&
        !(/^over$/i.test(hedge) && DURATION_AFTER.test(text.slice(at + m.text.length))) &&
        wording.plainOnly(m.value)
      ) {
        problems.push(
          `"${span?.phrase ?? m.text}" adds a qualifier the sources do not have for ${m.text}. Drop "${hedge}" and match the sources' wording.`,
        );
      }
    }
  }
  return [...new Set(problems)];
}

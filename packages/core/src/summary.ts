import { z } from 'zod';

/** Bump when the summarization prompt changes: summaries are keyed on (story, prompt version). */
export const PROMPT_VERSION = 'v6';

/** The one topic each story is filed under; readers filter by it. */
export const STORY_CATEGORIES = [
  'models',
  'agents',
  'infrastructure',
  'products',
  'research',
  'policy',
  'business',
  'other',
] as const;
export type StoryCategory = (typeof STORY_CATEGORIES)[number];

/** One key term from a story (plan Section 7.1): the v1 learning feature. */
export const VocabularyItem = z.object({
  term: z.string().min(1).describe('English term, exactly as it appears in the story sources'),
  definitionEn: z.string().min(1).describe('Short English definition of the term'),
  glossZh: z.string().min(1).describe('中文释义'),
});
export type VocabularyItem = z.infer<typeof VocabularyItem>;

/** Most vocabulary cards stored for one story; the writer is asked for 0-3. */
export const MAX_VOCABULARY_CARDS = 3;

export const StorySummary = z.object({
  headlineEn: z.string().min(1).describe('English headline, at most 12 words, concrete and specific'),
  summaryEn: z
    .string()
    .min(1)
    .describe('English summary, 1-3 sentences, at most 60 words, only facts from the sources'),
  whyEn: z
    .string()
    .default('')
    .describe(
      'Why this matters to a technology professional, one sentence, or empty when the sources do not support one',
    ),
  headlineZh: z.string().min(1).describe('中文标题，自然的中文新闻标题，不是英文直译'),
  summaryZh: z.string().min(1).describe('中文摘要，1-3 句，最多 100 个汉字，只用来源中的事实'),
  whyZh: z.string().default('').describe('为什么值得关注，一句话；来源不足以支持时留空'),
  category: z.enum(STORY_CATEGORIES).default('other').describe('The one best topic for this story'),
  importance: z
    .number()
    .int()
    .min(1)
    .max(5)
    .default(3)
    .describe('How much a technology professional should care: 5 major, 3 worth knowing, 1 minor'),
  // Looser than MAX_VOCABULARY_CARDS on purpose: an answer with a card too
  // many is trimmed by the writer activity, not rejected with its whole story.
  vocabulary: z
    .array(VocabularyItem)
    .max(5)
    .default([])
    .describe('0-3 terms this reader may not know, each with an English definition and a Chinese gloss'),
});
export type StorySummary = z.infer<typeof StorySummary>;

/**
 * The Step 8 self-check verdict: does a story's summary mention only facts
 * stated in the story's excerpts? `problems` names each unsupported claim
 * (empty when `ok` is true); the child workflow feeds it back into one
 * re-summarize attempt before giving up on the story.
 */
export const SummaryCheck = z
  .object({
    ok: z.boolean().describe('True only if every claim in the summary is supported by the excerpts'),
    problems: z
      .array(z.string())
      .describe('Each unsupported or invented claim, quoted or paraphrased; empty when ok is true'),
    /** Problems the checker listed that `verdictFromCheck` set aside, kept for reports. */
    ignored: z.array(z.string()).optional(),
  })
  // A verdict must agree with itself: ok=true with problems listed would
  // publish a summary the checker flagged, and ok=false with no problems
  // would re-summarize with empty feedback.
  .refine((v) => (v.ok ? v.problems.length === 0 : v.problems.length > 0), {
    message: 'ok must be true exactly when problems is empty',
  });
export type SummaryCheck = z.infer<typeof SummaryCheck>;

export const CHECK_PROBLEM_KINDS = [
  'not-stated',
  'contradicts',
  'overstated',
  'wrong-actor',
  'languages-differ',
] as const;

export const NUMBER_CHECK_VERDICTS = ['match', 'added-bound', 'dropped-qualifier', 'reversed-bound'] as const;

const NumberCheckEntry = z.object({
  number: z.string().describe('The number listed under Numbers to verify (exact digits/scale, e.g. "30", "2,200")'),
  summaryQualifier: z
    .string()
    .describe(
      'Qualifier or bound on this number in the summary (e.g. "over", "up to", "below", "nearly", "最高可达", "超"), or "none" if stated plainly',
    ),
  sourceQualifier: z
    .string()
    .describe(
      'Qualifier or bound on this number in the sources (e.g. "less than", "nearly", "最高可达", "以上", "1T以下"), or "none" if stated plainly',
    ),
  verdict: z
    .enum(NUMBER_CHECK_VERDICTS)
    .describe(
      '"match" if meaning and direction agree (including across English/Chinese or an approximation softening an exact figure); "added-bound" if summary adds a bound the sources lack; "dropped-qualifier" if sources require a bound or approximation and summary states it plainly; "reversed-bound" if the bound points the opposite way',
    ),
});

/**
 * What the fact-check model answers when the summary has no paired numbers to
 * verify. Keeping `problems` alone avoids distracting lightweight non-thinking
 * models (local Qwen 9.7B) with an empty `numberChecks` array.
 */
export const SummaryCheckAnswer = z.object({
  problems: z
    .array(
      z.object({
        claim: z.string().describe('The wrong words, copied exactly from the summary'),
        sourceSays: z.string().describe('What the sources say instead, or "not stated in the sources"'),
        mismatch: z
          .string()
          .describe('In a few words, how the claim differs from what the sources say; "none" if they agree'),
        kind: z.enum(CHECK_PROBLEM_KINDS),
        isError: z.boolean().describe('False if, after checking, the claim turns out to be supported'),
      }),
    )
    .describe('Only real errors; an empty list when the summary is faithful'),
});
export type SummaryCheckAnswer = z.infer<typeof SummaryCheckAnswer>;

/**
 * Schema used when deterministic number-context extraction found paired numbers:
 * `problems` stays first for general fact checking, and `numberChecks` requires
 * the model to verify each paired number's qualifier, bound, and direction.
 */
export const SummaryCheckAnswerWithNumbers = z.object({
  problems: SummaryCheckAnswer.shape.problems,
  numberChecks: z
    .array(NumberCheckEntry)
    .describe('Required: one entry for every number listed under Numbers to verify'),
});
export type SummaryCheckAnswerWithNumbers = z.infer<typeof SummaryCheckAnswerWithNumbers>;

/** Latin words and numbers, lowercased, and single CJK characters. */
function claimTokens(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[a-z0-9]+(?:[.,][0-9]+)*|[㐀-鿿]/g) ?? []
  );
}

/**
 * Share of a claim's words that must appear in the summary for the claim to
 * count as quoted from it. Below 1 so small copying slips (a dropped "the",
 * different punctuation) do not discard a real problem.
 */
const QUOTE_COVERAGE = 0.8;

/** True when `claim` reads as a quote from `summaryText`, allowing small copying slips. */
export function quotesSummary(claim: string, summaryText: string): boolean {
  const tokens = claimTokens(claim);
  if (tokens.length === 0) return false;
  const present = new Set(claimTokens(summaryText));
  return tokens.filter((t) => present.has(t)).length / tokens.length >= QUOTE_COVERAGE;
}

/**
 * A `mismatch` that names no difference. The 2026-11-30 replay (local Qwen)
 * marked confirmations as errors: "formerly Fourth Paradigm" was flagged with
 * 前第四范式 as what the source says. Asking for the difference first lets
 * the model say there is none, and this catches it whatever `isError` says.
 */
const NO_MISMATCH =
  /^(?:none|nothing|no (?:difference|mismatch|error|discrepancy)|n\/a|(?:it |they )?(?:agree|agrees|match|matches)|consistent|supported|无|没有|一致)$/i;

function namesNoMismatch(mismatch: string): boolean {
  return (
    NO_MISMATCH.test(
      mismatch
        .trim()
        .replace(/[.。!！]+$/, '')
        .trim(),
    ) || mismatch.trim() === ''
  );
}

/**
 * The verdict from a check answer. Combines failing `numberChecks` entries with
 * `problems` entries that mark an error, name a difference, and quote the
 * summary. Entries that confirm a claim, think aloud, or quote only the sources
 * are set aside in `ignored`.
 */
export function verdictFromCheck(
  answer: { numberChecks?: SummaryCheckAnswerWithNumbers['numberChecks']; problems: SummaryCheckAnswer['problems'] },
  summaryText: string,
): SummaryCheck {
  const problems: string[] = [];
  const ignored: string[] = [];
  const checkedNumbers = new Set<string>();
  for (const n of answer.numberChecks ?? []) {
    if (n.verdict === 'match') continue;
    const num = n.number.trim();
    const sumQ = n.summaryQualifier.trim();
    const srcQ = n.sourceQualifier.trim();
    if (num && /\d/.test(num)) checkedNumbers.add(num);
    if (n.verdict === 'added-bound') {
      problems.push(
        `Number "${num}": summary adds qualifier "${sumQ}" that the sources do not state (${srcQ && srcQ.toLowerCase() !== 'none' ? `sources say "${srcQ}"` : 'stated plainly'}). Match the sources' wording.`,
      );
    } else if (n.verdict === 'dropped-qualifier') {
      problems.push(
        `Number "${num}": summary drops the sources' qualifier "${srcQ}". Keep the qualifier as stated in the sources.`,
      );
    } else if (n.verdict === 'reversed-bound') {
      problems.push(
        `Number "${num}": summary qualifier "${sumQ}" reverses the sources' qualifier "${srcQ}". Match the sources' direction.`,
      );
    }
  }
  for (const p of answer.problems) {
    const line = `"${p.claim}": ${p.mismatch} (sources: ${p.sourceSays})`;
    if (p.isError && !namesNoMismatch(p.mismatch) && quotesSummary(p.claim, summaryText)) {
      // Avoid duplicate feedback when a numberCheck already flagged the same figure.
      if (![...checkedNumbers].some((num) => p.claim.includes(num))) problems.push(line);
    } else {
      ignored.push(line);
    }
  }
  return ignored.length > 0
    ? { ok: problems.length === 0, problems, ignored }
    : { ok: problems.length === 0, problems };
}

/**
 * LEARNING.md proposal 1 (2026-11-27): a deterministic guard against a
 * summary that describes its source material instead of the news. On the
 * first unattended morning a Hacker News link to a tweet (title, no excerpt)
 * was published as "Title-only listing lacks body text for story on Claude",
 * and the model fact-check passed it, because a summary saying "there is no
 * text" is faithful to no text.
 *
 * Skipping every story with an empty excerpt is NOT the fix: HN link items
 * and some feeds never carry one, and on that morning 10 of the 20 stories
 * had none, 9 of them published as honest title-based summaries. So the
 * title stays a valid source; only a summary that talks about the sources
 * themselves is rejected. The phrases are narrow on purpose (a false
 * positive costs one re-summarize, then a drop): they name the prompt's own
 * vocabulary ("excerpt") or the shape of a meta-summary, in both languages.
 */
const SOURCE_MATERIAL_PATTERNS: readonly RegExp[] = [
  /\bexcerpts?\b/i,
  /\bbody text\b/i,
  /\btitle[- ]only\b/i,
  /\bno (?:news )?content (?:is )?available to summari[sz]e\b/i,
  /暂无可总结/,
  /\binsufficient information for (?:a )?summary\b/i,
  /不足以进行摘要/,
  /\bno specific story details\b/i,
  /无具体故事细节/,
  /\bprovided (?:source|sources|text|article)\b/i,
  /摘录/,
  /正文/,
  /没有任何(?:文本|文字|内容)/,
  // Attribution filler, seen on 2026-11-27: it narrates the sources instead of
  // naming the publication or just stating the news.
  /\baccording to the (?:source|article title|title|headline)\b/i,
  /\bas stated in the (?:article )?(?:title|headline)\b/i,
  /\bthe (?:source|headline) (?:states|mentions|provides|indicates|does not)\b/i,
  /\bno (?:further|specific|factual) (?:details|facts|information)\b/i,
  /据(?:来源|该摘要|标题所示|文章标题)/,
  /来源(?:仅|称|文本|未|提供)/,
];

/** Headlines that report only that there was nothing to report. */
const EMPTY_HEADLINE_PATTERNS: readonly RegExp[] = [
  /\bno (?:news )?content (?:is )?available to summari[sz]e\b/i,
  /\btitle[- ]only (?:listing|post) lacks\b/i,
  /暂无可总结/,
  /仅包含标题的帖子缺少/,
  /\binsufficient information for (?:a )?summary\b/i,
  /不足以进行摘要/,
  /^no specific story details\b/i,
  /无具体故事细节/,
];

/**
 * True for a stored summary that carries no news at all. New summaries like
 * these are rejected by the self-check; this keeps older ones off the pages.
 * Narrower than sourceMaterialProblems on purpose: a real story with a
 * clumsy "according to the headline" stays.
 */
export const saysNothing = (summary: { headlineEn: string; headlineZh: string }): boolean =>
  EMPTY_HEADLINE_PATTERNS.some((p) => p.test(summary.headlineEn) || p.test(summary.headlineZh));

/**
 * Returns self-check problems (empty when clean) if any text field of the
 * summary describes the source material rather than the news. Used by the
 * `checkSummary` activity before the model check; the problem text becomes
 * the re-summarize feedback, so it says what to do instead.
 */
export function sourceMaterialProblems(summary: {
  headlineEn: string;
  summaryEn: string;
  headlineZh: string;
  summaryZh: string;
  whyEn?: string;
  whyZh?: string;
}): string[] {
  const text = [
    summary.headlineEn,
    summary.summaryEn,
    summary.headlineZh,
    summary.summaryZh,
    summary.whyEn ?? '',
    summary.whyZh ?? '',
  ].join('\n');
  const hits = new Set<string>();
  for (const pattern of SOURCE_MATERIAL_PATTERNS) {
    const match = pattern.exec(text);
    if (match) hits.add(match[0]);
  }
  if (hits.size === 0) return [];
  return [
    `The summary describes the source material (${[...hits].map((h) => `"${h}"`).join(', ')}) instead of the news. ` +
      'Write only what the sources say about the news itself; when a source has only a title, state what the title says, ' +
      'and never mention excerpts, missing text or the sources themselves.',
  ];
}

const EN_WORD = /[A-Za-z]{2,}/;
const ZH_CHAR = /\p{Script=Han}/gu;

function hanCount(text: string): number {
  return text.match(ZH_CHAR)?.length ?? 0;
}

/**
 * Deterministic structural guard for summary text fields. Catches degenerate
 * model output that satisfies Zod's `.min(1)` (for example `headlineZh: ", "`
 * seen on 2026-12-04 story-143) without adding heavy regex constraints to
 * Ollama's GBNF grammar.
 *
 * Required English fields must contain at least one English word; required
 * Chinese fields must contain at least two Chinese characters. Optional "why"
 * fields may be empty, but when non-empty must satisfy the same rule.
 */
export function summaryFormatProblems(summary: {
  headlineEn: string;
  summaryEn: string;
  headlineZh: string;
  summaryZh: string;
  whyEn?: string;
  whyZh?: string;
}): string[] {
  const problems: string[] = [];
  if (!EN_WORD.test(summary.headlineEn)) {
    problems.push(
      `English headline (${JSON.stringify(summary.headlineEn)}) is empty or malformed. Write a complete, concrete English headline.`,
    );
  }
  if (!EN_WORD.test(summary.summaryEn)) {
    problems.push(
      `English summary (${JSON.stringify(summary.summaryEn)}) is empty or malformed. Write 1-3 complete English sentences from the sources.`,
    );
  }
  if (hanCount(summary.headlineZh) < 2) {
    problems.push(
      `Chinese headline (${JSON.stringify(summary.headlineZh)}) is empty or malformed. Write a complete, natural Chinese headline.`,
    );
  }
  if (hanCount(summary.summaryZh) < 2) {
    problems.push(
      `Chinese summary (${JSON.stringify(summary.summaryZh)}) is empty or malformed. Write 1-3 complete Chinese sentences from the sources.`,
    );
  }
  if (summary.whyEn && summary.whyEn.trim().length > 0 && !EN_WORD.test(summary.whyEn)) {
    problems.push(
      `English "why" (${JSON.stringify(summary.whyEn)}) is malformed. Write a complete English sentence or leave it empty.`,
    );
  }
  if (summary.whyZh && summary.whyZh.trim().length > 0 && hanCount(summary.whyZh) < 2) {
    problems.push(
      `Chinese "why" (${JSON.stringify(summary.whyZh)}) is malformed. Write a complete Chinese sentence or leave it empty.`,
    );
  }
  return problems;
}

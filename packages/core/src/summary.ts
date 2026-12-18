import { z } from 'zod';
import { normalizeNumberText, numberMentions } from './podcast-numbers.ts';
import { bareMagnitudes, matchesSummaryNumber } from './summary-numbers.ts';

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

/**
 * What the fact-check model answers. Each item quotes the summary so
 * `verdictFromCheck` can set aside working notes, confirmations, and
 * ungrounded hallucinations from lightweight local models.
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

/**
 * Leading checker framing (e.g. "The summary states over 30 teams",
 * "Headline (EN): 'under $1M'", or "摘要称超过 30 支队伍") stripped before
 * quote-coverage matching so real catches wrapped in a field label or
 * attribution prefix are not set aside.
 */
const CLAIM_FRAMING =
  /^(?:(?:\d+\s*:\s*)?(?:headline|summary|why)\s*(?:\((?:en|zh)\))?\s*[:：]\s*|(?:the\s+)?(?:english\s+|chinese\s+)?(?:summary|headline|text|why(?:\s+line)?)\s+(?:states?|says?|claims?|reports?|writes?|mentions?|implies?|suggests?|adds?|uses?)(?:\s+that)?\s*[:,-]?\s*|(?:中文|英文)?(?:摘要|标题|正文)?(?:称|说|表示|声称|写道|指出)\s*[:：，,]?\s*)/i;

/** True when `claim` reads as a quote from `summaryText`, allowing small copying slips and checker framing. */
export function quotesSummary(claim: string, summaryText: string): boolean {
  const present = new Set(claimTokens(summaryText));
  const matches = (candidate: string): boolean => {
    const tokens = claimTokens(candidate);
    if (tokens.length === 0) return false;
    return tokens.filter((t) => present.has(t)).length / tokens.length >= QUOTE_COVERAGE;
  };
  if (matches(claim)) return true;
  let stripped = claim.trim();
  for (let i = 0; i < 3; i++) {
    const next = stripped
      .replace(CLAIM_FRAMING, '')
      .trim()
      .replace(/^(['"“‘])(.*)\1$/, '$2')
      .trim();
    if (next === stripped || next === '') break;
    stripped = next;
    if (matches(stripped)) return true;
  }
  return false;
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

const NOT_STATED_SOURCE =
  /^(?:not (?:stated|mentioned|in|found|specified|present)|none|n\/a|absent|nothing|no mention|无|未提及|未说明)/i;

const NON_MODEL_PREFIXES = new Set([
  'up',
  'to',
  'less',
  'more',
  'over',
  'under',
  'sub',
  'top',
  'tier',
  'day',
  'days',
  'week',
  'month',
  'year',
  'step',
  'phase',
  'stage',
  'round',
  'part',
  'level',
  'type',
  'gen',
  'mid',
  'pre',
  'post',
  'non',
  'covid',
]);

const VERSIONED_ID_PATTERN =
  /\b([A-Za-z][A-Za-z0-9]{1,24})-(?:[vV]?\d+(?:\.\d+)*[A-Za-z0-9]*|[A-Za-z]{1,6}\d+[A-Za-z0-9.]*)\b/g;

function extractVersionedIds(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(VERSIONED_ID_PATTERN)) {
    const prefix = (match[1] ?? '').toLowerCase();
    if (NON_MODEL_PREFIXES.has(prefix)) continue;
    found.push(match[0]);
  }
  return found;
}

function compactAlnum(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_]+/g, '');
}

/**
 * True when the checker's `sourceSays` field does not introduce specific numbers (>10) or
 * versioned model IDs absent from `sourceText`. Prevents a hallucinating checker from
 * poisoning the writer's rewrite prompt (e.g. story-311 Check #1 inventing "2026").
 */
export function isSourceCitationGrounded(sourceSays: string, sourceText: string): boolean {
  const trimmed = sourceSays.trim();
  if (!trimmed || NOT_STATED_SOURCE.test(trimmed)) return true;

  const normalizedSource = normalizeNumberText(sourceText);
  const allowedNumbers = [
    ...numberMentions(normalizedSource).map((m) => ({ value: m.value, text: m.text })),
    ...bareMagnitudes(sourceText).map((v) => ({ value: v, text: String(v) })),
  ];
  for (const m of numberMentions(normalizeNumberText(trimmed))) {
    // Check every figure > 10 including standalone years (`m.claim` is false on standalone years like "2026").
    if (m.value <= 10) continue;
    if (!allowedNumbers.some((src) => matchesSummaryNumber({ value: m.value, text: m.text }, src))) {
      return false;
    }
  }

  const compactSource = compactAlnum(sourceText);
  for (const id of extractVersionedIds(trimmed)) {
    if (!compactSource.includes(compactAlnum(id))) return false;
  }
  return true;
}

const CLAIM_STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'in',
  'on',
  'at',
  'to',
  'of',
  'for',
  'by',
  'with',
  'via',
  'and',
  'or',
]);

/**
 * True when a single sentence of `sourceText` directly supports `claim`'s numbers
 * and content words (preventing cross-clause bag-of-words false matches).
 */
function isClaimSupportedBySourceSentence(claim: string, sourceText: string): boolean {
  const claimNums = numberMentions(normalizeNumberText(claim)).filter((m) => m.value > 10);
  const contentToks = claimTokens(claim).filter((t) => !CLAIM_STOPWORDS.has(t));
  if (contentToks.length === 0) return false;

  for (const sentence of sourceText.split(/[.!?。！？;\n]+/)) {
    if (!sentence.trim()) continue;
    if (quotesSummary(claim, sentence)) return true;
    const normSentence = normalizeNumberText(sentence);
    const allowedNums = [
      ...numberMentions(normSentence).map((m) => ({ value: m.value, text: m.text })),
      ...bareMagnitudes(sentence).map((v) => ({ value: v, text: String(v) })),
    ];
    if (
      claimNums.length > 0 &&
      !claimNums.every((m) => allowedNums.some((src) => matchesSummaryNumber({ value: m.value, text: m.text }, src)))
    ) {
      continue;
    }
    const present = new Set(claimTokens(sentence));
    const hitRatio = contentToks.filter((t) => present.has(t)).length / contentToks.length;
    if (hitRatio >= (claimNums.length > 0 ? 0.66 : 0.8)) return true;
  }
  return false;
}

/**
 * The verdict from a check answer. Keeps `problems` entries that mark an error,
 * name a difference, and quote the summary (deduplicating repeated entries).
 * When `sourceText` is provided, also guards against checker self-poisoning:
 * if `sourceSays` cites numbers or versioned IDs absent from `sourceText`, the
 * entry is ignored when `claim` itself is grounded in `sourceText`, or its
 * `sourceSays` is sanitized so the hallucination is never fed into rewrites.
 */
export function verdictFromCheck(answer: SummaryCheckAnswer, summaryText: string, sourceText?: string): SummaryCheck {
  const problems: string[] = [];
  const ignored: string[] = [];
  for (const p of answer.problems) {
    const rawLine = `"${p.claim}": ${p.mismatch} (sources: ${p.sourceSays})`;
    if (!p.isError || namesNoMismatch(p.mismatch) || !quotesSummary(p.claim, summaryText)) {
      ignored.push(rawLine);
      continue;
    }
    if (sourceText !== undefined && !isSourceCitationGrounded(p.sourceSays, sourceText)) {
      if (
        p.kind !== 'wrong-actor' &&
        p.kind !== 'languages-differ' &&
        isClaimSupportedBySourceSentence(p.claim, sourceText)
      ) {
        ignored.push(rawLine);
        continue;
      }
      const sanitized = `"${p.claim}": ${p.mismatch} (sources: not stated in the sources)`;
      if (!problems.includes(sanitized)) problems.push(sanitized);
      continue;
    }
    if (!problems.includes(rawLine)) problems.push(rawLine);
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

const ALLOWED_TITLE_EXPANSIONS = new Set([
  'united states',
  'european union',
  'united kingdom',
  'white house',
  'artificial intelligence',
  'machine learning',
  'deep learning',
  'large language',
  'open source',
  'silicon valley',
  'wall street',
  'new york',
  'san francisco',
]);

/**
 * Deterministic entity & versioned-model-ID grounding check:
 * - Rejects hyphenated versioned model/product IDs (`DeepSeek-V3.5`, `DeepSeek-V3`, `GPT-5.2`)
 *   that appear nowhere in the sources (preventing model-version hallucinations like story-341).
 * - On title-only English stories (empty excerpts), rejects multi-word capitalized proper names
 *   (`Dario Amodei` in story-338) absent from the source title and outlet names.
 */
export function summaryEntityProblems(
  summary: {
    headlineEn: string;
    summaryEn: string;
    headlineZh: string;
    summaryZh: string;
    whyEn?: string;
    whyZh?: string;
  },
  sources: readonly { title: string; excerpt: string; source?: string }[],
): string[] {
  if (sources.length === 0) return [];
  const allSourceText = sources.flatMap((s) => [s.title, s.excerpt, s.source ?? '']).join('\n');
  const compactSource = compactAlnum(allSourceText);
  const problems: string[] = [];
  const seenIds = new Set<string>();

  const fields = [
    summary.headlineEn,
    summary.summaryEn,
    summary.whyEn ?? '',
    summary.headlineZh,
    summary.summaryZh,
    summary.whyZh ?? '',
  ];
  for (const field of fields) {
    if (!field) continue;
    for (const id of extractVersionedIds(field)) {
      const key = compactAlnum(id);
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      if (!compactSource.includes(key)) {
        problems.push(
          `"${id}" is not named in any source. Use the sources' exact model or product name, without inventing a version number.`,
        );
      }
    }
  }

  const titleOnlyEnglish = sources.every((s) => s.excerpt.trim() === '' && hanCount(s.title) === 0);
  if (titleOnlyEnglish) {
    const lowerSource = allSourceText.toLowerCase();
    const seenNames = new Set<string>();
    for (const field of [summary.headlineEn, summary.summaryEn]) {
      for (const match of field.matchAll(/\b([A-Z][a-z]{2,}\s+[A-Z][a-z]{2,})\b/g)) {
        const phrase = match[1] ?? '';
        const lower = phrase.toLowerCase();
        if (seenNames.has(lower) || ALLOWED_TITLE_EXPANSIONS.has(lower)) continue;
        seenNames.add(lower);
        const words = lower.split(/\s+/);
        if (!lowerSource.includes(lower) && !words.every((w) => lowerSource.includes(w))) {
          problems.push(
            `"${phrase}" is not named in the sources. State only what the title says, without adding names.`,
          );
        }
      }
    }
  }

  return problems;
}

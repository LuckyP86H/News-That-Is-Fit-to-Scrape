import { z } from 'zod';
import { normalizeNumberText, numberMentions, sameNumber } from './podcast-numbers.ts';
import { sentences } from './sentences.ts';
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
 * (empty when `ok` is true); the child workflow feeds it back into up to two
 * re-summarize attempts (with cumulative feedback) before giving up on the story.
 */
export const SummaryCheck = z
  .object({
    ok: z.boolean().describe('True only if every claim in the summary is supported by the excerpts'),
    problems: z
      .array(z.string())
      .describe('Each unsupported or invented claim, quoted or paraphrased; empty when ok is true'),
    /** Problems the checker listed that `verdictFromCheck` set aside, kept for reports. */
    ignored: z.array(z.string()).optional(),
    /**
     * Checker notes as written, for the problems whose account of the sources or
     * explanation could not be verified and so reached `problems` rewritten
     * (proposal 2.4.1). Kept for reports; never fed to the writer.
     */
    withheld: z.array(z.string()).optional(),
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
        sourceSays: z
          .string()
          .describe('The words of the sources that show the error, copied exactly, or "not stated in the sources"'),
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
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      // "NovaModel v3.5" and "NovaModel-3.5" name the same version.
      .replace(/(?<![a-z0-9])v(?=\d)/g, '')
      // Every dash, not only "-": publishers write "NovaModel‑3.5" with U+2011 or an en dash.
      .replace(/[\s\p{Pd}_]+/gu, '')
  );
}

/** True when the compacted `key` occurs in `compactText` as a whole version, never as the start of a longer one (V3 in V3.5). */
function containsId(compactText: string, key: string): boolean {
  for (let at = compactText.indexOf(key); at >= 0; at = compactText.indexOf(key, at + 1)) {
    if (!/^(?:\d|\.\d)/.test(compactText.slice(at + key.length, at + key.length + 2))) return true;
  }
  return false;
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
    if (!allowedNumbers.some((src) => matchesSummaryNumber(m, src))) {
      return false;
    }
  }

  const compactSource = compactAlnum(sourceText);
  for (const id of extractVersionedIds(trimmed)) {
    if (!containsId(compactSource, compactAlnum(id))) return false;
  }
  return true;
}

/**
 * Sentences and semicolon clauses of the source text (titles and excerpts, one
 * per line): uses `sentences()` so abbreviations ("U.S.", "Mr.", "Inc."),
 * decimals ("1.23") and versions ("V3.5") never split a sentence in half
 * (2026-12-30 story-544: splitting on "U.S." withheld a verbatim checker quote).
 */
function sourceSentences(sourceText: string): string[] {
  return sentences(sourceText)
    .flatMap((s) => s.split(/[;；]+/))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Share of `needle`'s tokens found in `hay` in the same order (longest common subsequence). */
function orderedCoverage(needle: readonly string[], hay: readonly string[]): number {
  if (needle.length === 0) return 0;
  const row = new Array<number>(hay.length + 1).fill(0);
  for (const token of needle) {
    let diagonal = 0;
    for (let j = 1; j <= hay.length; j++) {
      const above = row[j] as number;
      row[j] = token === hay[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1] as number);
      diagonal = above;
    }
  }
  return (row[hay.length] as number) / needle.length;
}

/** Every figure a piece of text states (digits, words, Chinese numerals and bare magnitudes). */
function statedFigures(text: string): { value: number; text: string }[] {
  return [
    ...numberMentions(normalizeNumberText(text)).map((m) => ({ value: m.value, text: m.text })),
    ...bareMagnitudes(text).map((v) => ({ value: v, text: String(v) })),
  ];
}

/** True when `span` states every figure (exact value) and versioned ID appearing in a quote. */
function spanSupportsEvidence(span: string, figures: readonly { value: number }[], ids: readonly string[]): boolean {
  if (figures.length > 0) {
    const allowed = statedFigures(span);
    if (!figures.every((m) => allowed.some((src) => sameNumber(m.value, src.value)))) return false;
  }
  if (ids.length > 0) {
    const compact = compactAlnum(span);
    if (!ids.every((id) => containsId(compact, compactAlnum(id)))) return false;
  }
  return true;
}

/**
 * True when `text` reads as a quote from ONE sentence of `sourceText`: at least
 * two tokens matching either an exact contiguous token span or at least
 * QUOTE_COVERAGE of its tokens in order inside one semicolon clause — or an
 * exact contiguous span across a semicolon within one `sentences()` unit where
 * each semicolon part is supported by its matched clause — with every figure
 * (exact value, including <= 10) and versioned ID stated by that span. The
 * source-side twin of `quotesSummary`, for the checker's own `sourceSays`
 * (proposal 2.4.1): a paraphrase, a translation or an attribution the checker
 * assembled from two sentences (2026-12-14 story-306: "the source attributes
 * the 1/20 to the PDD architecture") is not a quote.
 */
export function quotesSource(text: string, sourceText: string): boolean {
  const tokens = claimTokens(text);
  if (tokens.length < 2) return false;
  const exactSpan = ` ${tokens.join(' ')} `;
  const figures = numberMentions(normalizeNumberText(text));
  const ids = extractVersionedIds(text);
  const clauses = sourceSentences(sourceText);
  const inClause = clauses.some((clause) => {
    const hay = claimTokens(clause);
    return (
      (` ${hay.join(' ')} `.includes(exactSpan) || orderedCoverage(tokens, hay) >= QUOTE_COVERAGE) &&
      spanSupportsEvidence(clause, figures, ids)
    );
  });
  if (inClause) return true;
  if (!/[;；]/.test(text)) return false;
  const parts = text
    .split(/[;；]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return sentences(sourceText).some((s) => {
    if (!` ${claimTokens(s).join(' ')} `.includes(exactSpan) || !spanSupportsEvidence(s, figures, ids)) {
      return false;
    }
    // Each part must be supported by the clause it occupies in the matched
    // span occurrence: a repeated clause elsewhere must not mask a dropped
    // scale word ("…; Meridian raised 230" against "Meridian raised 230; …;
    // Meridian raised 230 million").
    const sentenceTokens = claimTokens(s);
    let spanAt = -1;
    for (let i = 0; i + tokens.length <= sentenceTokens.length; i++) {
      if (tokens.every((token, j) => token === sentenceTokens[i + j])) {
        spanAt = i;
        break;
      }
    }
    if (spanAt < 0) return false;
    const clauses = sourceSentences(s).map((clause) => ({ clause, length: claimTokens(clause).length }));
    let offset = spanAt;
    return parts.every((part) => {
      const partTokens = claimTokens(part);
      if (partTokens.length === 0) return true;
      let clauseAt = 0;
      let clauseStart = 0;
      while (clauseAt < clauses.length && offset >= clauseStart + (clauses[clauseAt]?.length ?? 0)) {
        clauseStart += clauses[clauseAt]?.length ?? 0;
        clauseAt++;
      }
      const clause = clauses[clauseAt]?.clause;
      offset += partTokens.length;
      if (clause === undefined) return false;
      return spanSupportsEvidence(clause, numberMentions(normalizeNumberText(part)), extractVersionedIds(part));
    });
  });
}

/** Leading framing around the checker's account of the sources ("The source says", "Source 2 title:", "原文称"). */
const SOURCE_FRAMING =
  /^(?:according to (?:the )?(?:sources?|article|excerpt|title)\s*\d*\s*[:,]?\s*|(?:the )?(?:sources?|article|excerpt|title|headline)\s*\d*(?:\s+(?:title|excerpt))?\s*(?:(?:states?|says?|reads?|reports?|writes?|mentions?|notes?|gives?)(?:\s+that)?)?\s*[:,-]?\s*|(?:来源|原文|标题|消息)\s*\d*\s*(?:称|说|写道|指出|提到|表示)?\s*[:：，,]?\s*)/i;

/** Quoted fragments inside the checker's account: "…", “…”, 「…」, 『…』 or '…'. */
const QUOTED_FRAGMENT = /["“「『]([^"”」』]{2,})["”」』]|(?<![A-Za-z])['‘]([^'’]{3,})['’](?![A-Za-z])/g;

/** Strips one matching outer quote pair unless the closing mark appears inside (so `"a" and "b"` stays intact). */
function stripMatchingOuterQuotes(text: string): string {
  const pairs: readonly [string, string][] = [
    ['"', '"'],
    ['“', '”'],
    ['「', '」'],
    ['『', '』'],
    ["'", "'"],
    ['‘', '’'],
  ];
  for (const [open, close] of pairs) {
    if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
      const inner = text.slice(1, -1).trim();
      if (!inner.includes(close)) return inner;
    }
  }
  return text;
}

/**
 * The part of the checker's `sourceSays` that may reach the writer: a "not
 * stated" marker as written, the whole account (unframed / outer-unquoted) when
 * it is itself a quote of one source sentence, or quoted fragments that
 * `quotesSource` finds in the SAME source sentence. Anything else (paraphrase,
 * translation, or an invented reading) is undefined: the finding still goes to
 * the writer, its evidence does not.
 */
function verifiedSourceSays(sourceSays: string, sourceText: string): string | undefined {
  const trimmed = sourceSays.trim();
  if (!trimmed || NOT_STATED_SOURCE.test(trimmed)) return trimmed || undefined;
  const unframed = trimmed.replace(SOURCE_FRAMING, '').trim();
  const unquoted = stripMatchingOuterQuotes(unframed);
  if (quotesSource(unquoted, sourceText)) return unquoted;
  if (unquoted !== unframed && quotesSource(unframed, sourceText)) return unframed;
  const fragments = [...trimmed.matchAll(QUOTED_FRAGMENT)].map((m) => (m[1] ?? m[2] ?? '').trim()).filter(Boolean);
  if (fragments.length === 0) return undefined;
  const quoted = fragments.filter((f) => quotesSource(f, sourceText));
  if (quoted.length === 0) return undefined;
  if (quoted.length > 1 && !sentences(sourceText).some((s) => quoted.every((f) => quotesSource(f, s)))) {
    return undefined;
  }
  return quoted.map((f) => `"${f}"`).join('; ');
}

/** What a rewritten problem says in place of a checker explanation that brings in an unsourced figure or ID. */
const KIND_NOTES: Record<(typeof CHECK_PROBLEM_KINDS)[number], string> = {
  'not-stated': 'the sources do not state this',
  contradicts: 'this contradicts the sources',
  overstated: 'this is stated with more certainty than the sources give it',
  'wrong-actor': 'this changes who did what',
  'languages-differ': 'the English and Chinese versions say different things',
};

/** In place of a `sourceSays` that could not be found in the sources. */
const UNVERIFIED_SOURCE = "the checker's account was not found in the sources; check this claim against them";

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

  for (const sentence of sourceSentences(sourceText)) {
    if (quotesSummary(claim, sentence)) return true;
    const allowedNums = statedFigures(sentence);
    if (claimNums.length > 0 && !claimNums.every((m) => allowedNums.some((src) => matchesSummaryNumber(m, src)))) {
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
 * When `sourceText` is provided, also guards against checker self-poisoning
 * (2026-12-14 stories 306 and 311, proposal 2.4.1), because `problems` is the
 * writer's rewrite feedback:
 * - an entry whose `sourceSays` or `mismatch` brings in a figure or versioned ID
 *   the sources (or, for `mismatch`, the claim) never state is ignored when the
 *   claim itself is supported by one source sentence;
 * - otherwise only checker text that can be verified reaches the writer:
 *   `sourceSays` only as a quote of the sources (`quotesSource`), `mismatch` only
 *   when it brings in no unsourced figure or ID. The rest is replaced by neutral
 *   words and kept, as written, in `withheld`.
 */
export function verdictFromCheck(answer: SummaryCheckAnswer, summaryText: string, sourceText?: string): SummaryCheck {
  const problems: string[] = [];
  const ignored: string[] = [];
  const withheld: string[] = [];
  for (const p of answer.problems) {
    const rawLine = `"${p.claim}": ${p.mismatch} (sources: ${p.sourceSays})`;
    if (!p.isError || namesNoMismatch(p.mismatch) || !quotesSummary(p.claim, summaryText)) {
      ignored.push(rawLine);
      continue;
    }
    let line = rawLine;
    if (sourceText !== undefined) {
      const groundedNote = isSourceCitationGrounded(p.mismatch, `${sourceText}\n${p.claim}`);
      if (
        (!groundedNote || !isSourceCitationGrounded(p.sourceSays, sourceText)) &&
        p.kind !== 'wrong-actor' &&
        p.kind !== 'languages-differ' &&
        isClaimSupportedBySourceSentence(p.claim, sourceText)
      ) {
        ignored.push(rawLine);
        continue;
      }
      const evidence = verifiedSourceSays(p.sourceSays, sourceText);
      line = `"${p.claim}": ${groundedNote ? p.mismatch : KIND_NOTES[p.kind]} (sources: ${evidence ?? UNVERIFIED_SOURCE})`;
      if ((evidence === undefined || !groundedNote) && !withheld.includes(rawLine)) withheld.push(rawLine);
    }
    if (!problems.includes(line)) problems.push(line);
  }
  return {
    ok: problems.length === 0,
    problems,
    ...(ignored.length > 0 ? { ignored } : {}),
    ...(withheld.length > 0 ? { withheld } : {}),
  };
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
 * An English source thinner than this (a 0-char HN link, a 337-char RSS teaser
 * ending in "[…]", 2026-12-16 stories 338/339/341) gives the writer nothing to
 * draw a name from, so every name it writes must be in the source. The same
 * 500 characters as the stub gate (`assessGroupSufficiency`'s `thinChars`).
 */
const THIN_EXCERPT_CHARS = 500;

/** A Title Case headline ("Startup Raises Funds For Robot Hands") capitalizes ordinary words, so its pairs are not names. */
function isTitleCase(text: string): boolean {
  const words = text.match(/[A-Za-z][A-Za-z'’-]{3,}/g) ?? [];
  return words.length >= 3 && words.filter((w) => /^[A-Z]/.test(w)).length / words.length >= 0.8;
}

/**
 * Deterministic entity & versioned-model-ID grounding check:
 * - Rejects hyphenated versioned model/product IDs (`NovaModel-V3.5`, `NovaModel-V3`)
 *   that appear nowhere in the sources (preventing model-version hallucinations like story-341),
 *   whatever dash or `v` the source writes the version with.
 * - On thin English stories (no excerpt, or a stub under THIN_EXCERPT_CHARS), rejects
 *   multi-word capitalized proper names (an invented person, as in story-338) whose words are
 *   not all words of the sources' titles, excerpts and outlet names.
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
      if (!containsId(compactSource, key)) {
        problems.push(
          `"${id}" is not named in any source. Use the sources' exact model or product name, without inventing a version number.`,
        );
      }
    }
  }

  const thinEnglish = sources.every(
    (s) => s.excerpt.trim().length < THIN_EXCERPT_CHARS && hanCount(s.title) === 0 && hanCount(s.excerpt) === 0,
  );
  if (thinEnglish) {
    const lowerSource = allSourceText.toLowerCase();
    // Whole words, not substrings: "ann" hides in "announce" and "lee" in "fleet".
    const sourceWords = new Set(lowerSource.match(/[a-z]+/g) ?? []);
    const seenNames = new Set<string>();
    const fields = isTitleCase(summary.headlineEn) ? [summary.summaryEn] : [summary.headlineEn, summary.summaryEn];
    for (const field of fields) {
      for (const match of field.matchAll(/\b([A-Z][a-z]{2,}\s+[A-Z][a-z]{2,})\b/g)) {
        const phrase = match[1] ?? '';
        const lower = phrase.toLowerCase();
        if (seenNames.has(lower) || ALLOWED_TITLE_EXPANSIONS.has(lower)) continue;
        seenNames.add(lower);
        const words = lower.split(/\s+/);
        if (!lowerSource.includes(lower) && !words.every((w) => sourceWords.has(w))) {
          problems.push(
            `"${phrase}" is not named in the sources. State only what the title says, without adding names.`,
          );
        }
      }
    }
  }

  return problems;
}

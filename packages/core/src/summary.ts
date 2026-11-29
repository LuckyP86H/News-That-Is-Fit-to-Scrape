import { z } from 'zod';

/** Bump when the summarization prompt changes: summaries are keyed on (story, prompt version). */
export const PROMPT_VERSION = 'v3';

/**
 * Explicit target-reader persona embedded into summarization prompts (P1):
 * calibrates both editorial tone and glossary selection to an SDE III baseline.
 */
export const AUDIENCE_PROFILE =
  'Target audience: a tech-industry professional (SDE III baseline) fluent in software engineering, cloud infrastructure, Git, web/mobile apps, APIs, and standard ML/LLM concepts. ' +
  'Skip beginner explanations and never emit glossary cards for baseline terms (such as AI, API, web apps, mobile apps, software, enterprise, experiments, players, fun, or usable). ' +
  'Focus on concise, high-signal technical and industry substance, reserving vocabulary cards only for specialized research/domain/policy concepts, novel benchmarks, or non-CS domain terms.';

export const STORY_CATEGORIES = ['models', 'agents', 'chips', 'open-source', 'industry', 'research', 'policy'] as const;
export type StoryCategory = (typeof STORY_CATEGORIES)[number];

export const STORY_SIGNIFICANCE = ['lead', 'notable', 'brief'] as const;
export type StorySignificance = (typeof STORY_SIGNIFICANCE)[number];

/** One key term from a story (plan Section 7.1): the v1 learning feature. */
export const VocabularyItem = z.object({
  term: z.string().min(1).describe('English term, exactly as it appears in the story sources'),
  definitionEn: z.string().min(1).describe('Short English definition of the term'),
  glossZh: z.string().min(1).describe('中文释义'),
});
export type VocabularyItem = z.infer<typeof VocabularyItem>;

export const StorySummary = z.object({
  headlineEn: z.string().min(1).describe('English headline, at most 12 words'),
  summaryEn: z.string().min(1).describe('English summary, at most 80 words, only facts from the sources'),
  headlineZh: z.string().min(1).describe('中文标题'),
  summaryZh: z.string().min(1).describe('中文摘要，最多 120 个汉字，只用来源中的事实'),
  category: z.enum(STORY_CATEGORIES).optional().describe('Editorial topic bucket for the story'),
  significance: z
    .enum(STORY_SIGNIFICANCE)
    .optional()
    .describe('Editorial weight: lead (major shift), notable (substantive), or brief (minor/thin)'),
  whyItMattersEn: z
    .string()
    .optional()
    .describe('1-sentence grounded impact dek in English; empty string when sources are thin'),
  whyItMattersZh: z.string().optional().describe('1 句有来源依据的中文影响解读；来源单薄时设为空字符串'),
  vocabulary: z
    .array(VocabularyItem)
    .min(0)
    .max(5)
    .describe(
      '0-4 specialized key terms grounded in the story (0 when thin), with English definition and Chinese gloss',
    ),
});
export type StorySummary = z.infer<typeof StorySummary>;

/** One item-level vocabulary problem flagged by deterministic guards or the fact-checker model. */
export const VocabularyCardProblem = z.object({
  term: z.string().min(1).describe('The vocabulary term whose card failed verification'),
  reason: z.string().min(1).describe('Why the vocabulary card is unsupported, inaccurate, or unsuitable'),
});
export type VocabularyCardProblem = z.infer<typeof VocabularyCardProblem>;

/**
 * The Step 8 self-check verdict: does a story's summary mention only facts
 * stated in the story's excerpts? `problems` names each unsupported claim
 * (empty when `ok` is true); the child workflow feeds it back into one
 * re-summarize attempt before giving up on the story. `vocabularyProblems`
 * carries item-level glossary issues so bad cards can be pruned individually
 * without dropping a story whose headline and summary passed (`ok: true`).
 */
export const SummaryCheck = z
  .object({
    ok: z.boolean().describe('True only if every claim in the summary and headlines is supported by the excerpts'),
    problems: z
      .array(z.string())
      .describe('Each unsupported or invented claim in the summary/headlines; empty when ok is true'),
    vocabularyProblems: z
      .array(VocabularyCardProblem)
      .optional()
      .default([])
      .describe('Unsupported, guessed, or mismatched vocabulary cards; may be non-empty even when ok is true'),
  })
  // A verdict must agree with itself: ok=true with problems listed would
  // publish a summary the checker flagged, and ok=false with no problems
  // would re-summarize with empty feedback. Rejecting the inconsistent
  // verdict at parse time makes the check activity retry instead.
  .refine((v) => (v.ok ? v.problems.length === 0 : v.problems.length > 0), {
    message: 'ok must be true exactly when problems is empty',
  });
export type SummaryCheck = z.infer<typeof SummaryCheck>;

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
  /\bprovided (?:source|sources|text|article)\b/i,
  /摘录/,
  /正文/,
  /没有任何(?:文本|文字|内容)/,
];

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
}): string[] {
  const text = [summary.headlineEn, summary.summaryEn, summary.headlineZh, summary.summaryZh].join('\n');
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

const BRACKET_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /\[\s*(?:brand|product|company|model|term|name|placeholder|insert|todo|n\/a|tbd)[^\]]*\]/i,
  /\[[^\]]*(?:品牌|产品|公司|模型|名称|占位|待填|未提供|保留英文)[^\]]*\]/,
];

const MISSING_DEFINITION_PATTERNS: readonly RegExp[] = [
  /^(?:not defined|undefined|no definition|n\/a|tbd|todo|unknown)\.?$/i,
  /\bnot (?:defined|explained|specified|mentioned|provided|stated|described) in (?:the )?(?:source|sources|text|article|excerpt|excerpts|title|context|passage)s?\b/i,
  /\bno definition (?:is )?(?:provided|given|available|found)\b/i,
  /\b(?:definition|meaning) (?:is )?not (?:provided|given|available|stated|specified)\b/i,
  /(?:来源|原文|文本|文章|摘录|文中|标题){1,2}中?(?:未|没有)(?:定义|提供|说明|提及|解释|给出)/,
  /未(?:提供|给出)(?:定义|释义|解释|说明)/,
  /^(?:未定义|无定义|无释义|含义不明|未知|暂无)[。.]?$/,
];

const META_VOCAB_TERMS: ReadonlySet<string> = new Set([
  'fact-check',
  'fact check',
  'fact-checker',
  'fact checker',
  'facts stated',
  'source',
  'sources',
  'source text',
  'provided source',
  'provided sources',
  'excerpt',
  'excerpts',
  'excerpt section',
  'body text',
  'article title',
  'title-only',
  'title only',
]);

const META_LEAKAGE_PATTERNS: readonly RegExp[] = [
  /此处保留英文|保留英文原名|不翻译(?:品牌|产品|专有名词)/,
  /\bkeep (?:them|it|brand\b|product\b)[^.\n]*in english\b/i,
  /\bdo not translate (?:brand|product)\b/i,
  /\b(?:provided|given) (?:source|sources|text|article|excerpt|excerpts)\b/i,
  /\bexcerpts? section\b/i,
  /\b(?:in|from|according to|stated in) the (?:excerpts?|source text|article title|body text)\b/i,
  /\bfacts stated\b/i,
  /\bbody text\b/i,
  /\barticle title\b/i,
  /摘录部分/,
];

/**
 * Baseline everyday/CS words that never merit a glossary card for an SDE III
 * reader. Excludes business/metrics terms used in existing fixtures (`revenue`,
 * `quarterly`, `demand`).
 */
const TRIVIAL_SDE_TERMS: ReadonlySet<string> = new Set([
  'ai',
  'artificial intelligence',
  'machine learning',
  'api',
  'apis',
  'web app',
  'web apps',
  'mobile app',
  'mobile apps',
  'app',
  'apps',
  'fun',
  'usable',
  'player',
  'players',
  'experiment',
  'experiments',
  'enterprise',
  'enterprises',
  'group chat',
  'group chats',
  'website',
  'websites',
  'software',
  'internet',
  'computer',
  'computers',
]);

const GROUNDING_STOPWORDS: ReadonlySet<string> = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'over',
  'under',
  'between',
  'through',
  'without',
  'within',
  'about',
  'via',
  'per',
]);

const ACRONYM_GROUPS: readonly (readonly string[])[] = [
  ['sota', 'state-of-the-art', 'state of the art'],
  ['llm', 'llms', 'large language model', 'large language models'],
  ['moe', 'mixture of experts', 'mixture-of-experts'],
  ['rag', 'retrieval-augmented generation', 'retrieval augmented generation'],
  ['rlhf', 'reinforcement learning from human feedback'],
  ['cot', 'chain of thought', 'chain-of-thought'],
  ['vlm', 'vlms', 'vision-language model', 'vision language model', 'vision-language models', 'vision language models'],
  ['lora', 'low-rank adaptation', 'low rank adaptation'],
  ['gpu', 'gpus', 'graphics processing unit', 'graphics processing units'],
  ['tpu', 'tpus', 'tensor processing unit', 'tensor processing units'],
  ['npu', 'npus', 'neural processing unit', 'neural processing units'],
  ['agi', 'artificial general intelligence'],
  ['ipo', 'initial public offering'],
];

function normalizeTerm(term: string): string {
  return term.trim().replace(/\s+/g, ' ').toLowerCase();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsBoundedPhrase(haystackLower: string, phraseLower: string): boolean {
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(phraseLower)}(?:$|[^a-z0-9])`);
  return pattern.test(haystackLower);
}

function wordStem(word: string): string {
  for (const suffix of [
    'izations',
    'isations',
    'ization',
    'isation',
    'ational',
    'ations',
    'ation',
    'izers',
    'isers',
    'izer',
    'iser',
    'izing',
    'ising',
    'ized',
    'ised',
    'izes',
    'ises',
    'ize',
    'ise',
    'atives',
    'ative',
    'iveness',
    'fulness',
    'ousness',
    'ments',
    'ment',
    'ingly',
    'edly',
    'ings',
    'ing',
    'ions',
    'ion',
    'ties',
    'ity',
    'ies',
    'ers',
    'er',
    'ed',
    'es',
    'ly',
    'al',
    's',
  ]) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4) {
      const base = word.slice(0, -suffix.length);
      return suffix === 'ies' ? `${base}y` : base;
    }
  }
  return word;
}

function wordsMatch(termWord: string, textWord: string): boolean {
  if (termWord === textWord) return true;
  if (termWord.endsWith('s') && termWord.slice(0, -1) === textWord) return true;
  if (textWord.endsWith('s') && textWord.slice(0, -1) === termWord) return true;
  if (termWord.length >= 4 && textWord.startsWith(termWord)) return true;
  if (textWord.length >= 4 && termWord.startsWith(textWord)) return true;
  const stemA = wordStem(termWord);
  const stemB = wordStem(textWord);
  return stemA.length >= 4 && stemA === stemB;
}

function isTermGrounded(term: string, combinedEnglishText: string): boolean {
  const norm = normalizeTerm(term);
  if (norm === '') return false;
  const lower = combinedEnglishText.toLowerCase();

  if (norm.length >= 3 && lower.includes(norm)) return true;
  if (norm.length < 3 && containsBoundedPhrase(lower, norm)) return true;

  const rawTokens = norm.split(/[^a-z0-9]+/).filter(Boolean);
  for (const group of ACRONYM_GROUPS) {
    if (group.includes(norm) || rawTokens.some((tok) => group.includes(tok))) {
      if (group.some((alias) => containsBoundedPhrase(lower, alias))) return true;
    }
  }

  const termWords = rawTokens.filter((w) => w.length >= 3 && !GROUNDING_STOPWORDS.has(w));
  if (termWords.length === 0) {
    return lower.includes(norm);
  }
  const textWords = lower.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  return termWords.some((tw) => textWords.some((cw) => wordsMatch(tw, cw)));
}

/**
 * Pure deterministic validator for story vocabulary cards (P1): inspects
 * `term`, `definitionEn`, and `glossZh` for placeholders, prompt-scaffolding
 * leakage, duplicates, trivial SDE-III baseline filler, and ungrounded terms.
 */
export function vocabularyCardProblems(
  cards: readonly VocabularyItem[],
  context?: { headlineEn?: string; summaryEn?: string; sourceText?: string },
): VocabularyCardProblem[] {
  const problems: VocabularyCardProblem[] = [];
  const seenTerms = new Set<string>();
  const combinedEnglish = [context?.headlineEn, context?.summaryEn, context?.sourceText]
    .filter(Boolean)
    .join(' ')
    .trim();
  const checkGrounding = combinedEnglish.length > 0 && /[a-z]/i.test(combinedEnglish);

  for (const card of cards) {
    const norm = normalizeTerm(card.term);
    const isDuplicate = seenTerms.has(norm);
    seenTerms.add(norm);

    const defTrimmed = card.definitionEn.trim();
    const glossTrimmed = card.glossZh.trim();
    const allFields = `${card.term}\n${defTrimmed}\n${glossTrimmed}`;

    if (
      BRACKET_PLACEHOLDER_PATTERNS.some((p) => p.test(allFields)) ||
      MISSING_DEFINITION_PATTERNS.some((p) => p.test(defTrimmed) || p.test(glossTrimmed))
    ) {
      problems.push({
        term: card.term,
        reason: `Placeholder or missing definition in vocabulary card for "${card.term}"`,
      });
      continue;
    }

    if (META_VOCAB_TERMS.has(norm) || META_LEAKAGE_PATTERNS.some((p) => p.test(allFields))) {
      problems.push({
        term: card.term,
        reason: `Prompt-scaffolding or meta-language leaked into vocabulary card for "${card.term}"`,
      });
      continue;
    }

    if (TRIVIAL_SDE_TERMS.has(norm)) {
      problems.push({
        term: card.term,
        reason: `Trivial baseline term "${card.term}" does not need a glossary card for an SDE III audience`,
      });
      continue;
    }

    if (isDuplicate) {
      problems.push({
        term: card.term,
        reason: `Duplicate vocabulary term "${card.term}" in the same story`,
      });
      continue;
    }

    if (checkGrounding && !isTermGrounded(card.term, combinedEnglish)) {
      problems.push({
        term: card.term,
        reason: `Term "${card.term}" is not grounded in the story sources or summary`,
      });
    }
  }

  return problems;
}

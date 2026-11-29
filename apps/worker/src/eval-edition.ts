// Reusable news & vocabulary quality evaluation suite + CLI runner:
//   `node apps/worker/src/eval-edition.ts <edition.json> [--live] [--provider=auto|ollama|gemini] [--model=<id>] [--format=markdown|json] [--out=<file>]`
// Pure deterministic evaluators (`auditVocabularyCard`, `auditEdition`,
// `formatAuditMarkdown`) run synchronously with zero I/O; `--live` mode layers
// a strict per-card LanguageModel check (Ollama or Google Gemini) on top of
// the deterministic guards.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sourceMaterialProblems } from '@newsroom/core';
import { type LanguageModel, Output, simulateReadableStream, streamText } from 'ai';
import { ollama } from 'ollama-ai-provider-v2';
import { z } from 'zod';

/** Default newsroom secrets file outside the repo (mode 600 on the owner's Mac). */
export const DEFAULT_SECRETS_FILE = join(homedir(), 'Library', 'Application Support', 'newsroom', 'secrets.env');

export interface EvalVocabularyCard {
  term: string;
  definitionEn: string;
  glossZh: string;
}

export interface EvalExcerpt {
  title: string;
  excerpt: string;
  source?: string;
}

export interface EvalStoryContext {
  headlineEn: string;
  summaryEn: string;
  headlineZh: string;
  summaryZh: string;
  sources?: { name: string; url: string }[];
  excerpts?: EvalExcerpt[];
}

export interface EvalStoryInput extends EvalStoryContext {
  vocabulary: EvalVocabularyCard[];
}

export interface EvalEditionInput {
  date: string;
  storyCount?: number;
  missingSources?: string[];
  stories: EvalStoryInput[];
}

export type CardVerdict = 'caught-error' | 'trivial-for-sde' | 'clean';

export type CardFindingCategory =
  | 'placeholder-definition'
  | 'prompt-leakage'
  | 'semantic-mismatch'
  | 'unanchored-term'
  | 'unsupported-definition'
  | 'bad-gloss'
  | 'trivial-for-sde'
  | 'clean';

export type StoryFindingCategory = 'meta-summary' | 'translationese' | 'pr-fluff' | 'headline-bloat';

export interface VocabularyFinding {
  severity: 'error' | 'editorial';
  category: Exclude<CardFindingCategory, 'clean'>;
  field: 'term' | 'definitionEn' | 'glossZh' | 'card';
  reason: string;
}

export interface CardAuditResult {
  term: string;
  definitionEn: string;
  glossZh: string;
  verdict: CardVerdict;
  category: CardFindingCategory;
  reason: string;
  findings: VocabularyFinding[];
  checkedBy: 'deterministic' | 'model';
}

export interface StoryFinding {
  category: StoryFindingCategory;
  reason: string;
}

export interface StoryAuditResult {
  storyNumber: number;
  headlineEn: string;
  headlineZh: string;
  ok: boolean;
  storyFindings: StoryFinding[];
  cards: CardAuditResult[];
}

export interface EditionAuditSummary {
  storyCount: number;
  cleanStoryCount: number;
  flaggedStoryCount: number;
  metaSummaryStoryCount: number;
  editorialIssueStoryCount: number;
  cardCount: number;
  caughtErrorCount: number;
  trivialForSdeCount: number;
  cleanCardCount: number;
}

export interface EditionAuditReport {
  date: string;
  mode: 'deterministic' | 'live';
  modelName?: string;
  summary: EditionAuditSummary;
  stories: StoryAuditResult[];
}

const EditionJsonSchema = z.object({
  date: z.string().min(1),
  storyCount: z.number().int().nonnegative().optional(),
  missingSources: z.array(z.string()).optional(),
  stories: z.array(
    z.object({
      headlineEn: z.string(),
      summaryEn: z.string(),
      headlineZh: z.string(),
      summaryZh: z.string(),
      vocabulary: z.array(
        z.object({
          term: z.string(),
          definitionEn: z.string(),
          glossZh: z.string(),
        }),
      ),
      sources: z.array(z.object({ name: z.string(), url: z.string() })).optional(),
      excerpts: z
        .array(
          z.object({
            title: z.string(),
            excerpt: z.string(),
            source: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

export function parseEditionJson(raw: string): EvalEditionInput {
  const parsed: unknown = JSON.parse(raw);
  return EditionJsonSchema.parse(parsed);
}

/**
 * Structured verdict returned by the per-card LanguageModel self-check in `--live` mode.
 * Enforces internal consistency at parse time just like `SummaryCheck`.
 */
export const VocabModelVerdict = z
  .object({
    ok: z
      .boolean()
      .describe('True only if term, definitionEn, and glossZh are accurate and grounded in the story context'),
    category: z
      .enum(['clean', 'semantic-mismatch', 'unsupported-definition', 'bad-gloss', 'unanchored-term'])
      .describe('clean when ok is true; otherwise the specific failure category'),
    reason: z.string().describe('Empty string when ok is true; concise explanation of the error when ok is false'),
  })
  .refine(
    (v) => (v.ok ? v.category === 'clean' && v.reason.trim() === '' : v.category !== 'clean' && v.reason.trim() !== ''),
    {
      message: 'ok=true requires category="clean" and empty reason; ok=false requires a failure category and reason',
    },
  );
export type VocabModelVerdict = z.infer<typeof VocabModelVerdict>;

// --- Story-level patterns ---

const EXTRA_META_SUMMARY_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /\baccording to the sources?\b/i, label: 'According to the source' },
  { pattern: /\bbased on source \d+\b/i, label: 'Based on Source N' },
  { pattern: /\bsource \d+ (?:provides|contains|states)\b/i, label: 'Source N meta-reference' },
  {
    pattern: /\bno (?:news content|specific story details|specific facts|further details|textual evidence)\b/i,
    label: 'No news content / details refusal',
  },
  { pattern: /\binsufficient information for summary\b/i, label: 'Insufficient information refusal' },
  { pattern: /\bas stated in the (?:article )?title\b/i, label: 'as stated in the article title' },
  { pattern: /\bonly provides a title\b/i, label: 'only provides a title' },
  { pattern: /\btitle published on\b/i, label: 'Title published on ...' },
  { pattern: /\bmentioned on hacker news\b/i, label: 'mentioned on Hacker News' },
  { pattern: /\btitle on hacker news claims\b/i, label: 'Title on Hacker News claims' },
  { pattern: /\bdoes not state any specific facts\b/i, label: 'does not state any specific facts' },
  { pattern: /据文章标题所示/, label: '据文章标题所示' },
  { pattern: /据来源称/, label: '据来源称' },
  { pattern: /该摘要指出/, label: '该摘要指出' },
  { pattern: /暂无可总结的新闻内容/, label: '暂无可总结的新闻内容' },
  { pattern: /来源\s*\d*\s*(?:仅提供|包含不足以|未提供)/, label: '来源仅提供/未提供' },
  { pattern: /基于来源\s*\d+/, label: '基于来源 N' },
  { pattern: /无具体故事细节/, label: '无具体故事细节' },
  { pattern: /未陈述任何具体事实/, label: '未陈述任何具体事实' },
];

const TRANSLATIONESE_PATTERNS: readonly { pattern: RegExp; field: 'en' | 'zh'; label: string }[] = [
  {
    pattern: /一项新的.{1,25}被(?:提出|发布|开源|引入)/,
    field: 'zh',
    label: 'passive Chinese calque (一项新的...被提出)',
  },
  { pattern: /一个针对.{1,25}被提及/, field: 'zh', label: 'passive Chinese calque (一个针对...被提及)' },
  { pattern: /据文章标题所示/, field: 'zh', label: 'meta-translationese opener (据文章标题所示)' },
  { pattern: /原因是针对.{1,25}的更严格/, field: 'zh', label: 'awkward causal calque (原因是针对...的更严格)' },
  { pattern: /\bnetizens\b/i, field: 'en', label: 'Chinglish calque "netizens" (prefer "users")' },
  { pattern: /\bhigh-model\b/i, field: 'en', label: 'literal calque "high-model" for 高模 (prefer "high-poly")' },
];

const PR_FLUFF_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  {
    pattern: /\bstated that enterprises need useful ai\b/i,
    label: 'tautological PR quote ("enterprises need useful AI")',
  },
  {
    pattern: /\bunlock global growth for enterprises\b/i,
    label: 'press-release slogan ("unlock global growth for enterprises")',
  },
  {
    pattern: /\bopen new spaces for global growth\b/i,
    label: 'press-release slogan ("open new spaces for global growth")',
  },
  {
    pattern: /\bentering a new phase, with multiple players moving towards this sector\b/i,
    label: 'vague sector filler without concrete metrics or named companies',
  },
  { pattern: /打开企业全球增长新空间/, label: 'PR slogan (打开企业全球增长新空间)' },
  { pattern: /企业需要有用的人工智能/, label: 'tautological PR quote (企业需要有用的人工智能)' },
];

export const MAX_HEADLINE_WORDS_EN = 18;

function countEnglishWords(text: string): number {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Evaluates a story's bilingual headlines and summaries for meta-summary slop
 * and SDE-III editorial quality defects (passive translationese, PR fluff, headline bloat).
 */
export function auditStoryProse(story: EvalStoryContext): StoryFinding[] {
  const findings: StoryFinding[] = [];
  const coreMeta = sourceMaterialProblems(story);
  const fullText = [story.headlineEn, story.summaryEn, story.headlineZh, story.summaryZh].join('\n');
  const extraMetaHits: string[] = [];
  for (const { pattern, label } of EXTRA_META_SUMMARY_PATTERNS) {
    if (pattern.test(fullText)) {
      extraMetaHits.push(label);
    }
  }
  if (coreMeta.length > 0 || extraMetaHits.length > 0) {
    const details = [
      ...(coreMeta.length > 0 ? [coreMeta[0] ?? 'source-material reference'] : []),
      ...(extraMetaHits.length > 0 ? [`Meta-summary phrasing: ${extraMetaHits.join(', ')}`] : []),
    ];
    findings.push({
      category: 'meta-summary',
      reason: details.join(' | '),
    });
  }

  const enText = `${story.headlineEn}\n${story.summaryEn}`;
  const zhText = `${story.headlineZh}\n${story.summaryZh}`;
  const translationeseHits: string[] = [];
  for (const { pattern, field, label } of TRANSLATIONESE_PATTERNS) {
    const target = field === 'en' ? enText : zhText;
    if (pattern.test(target)) {
      translationeseHits.push(label);
    }
  }
  if (translationeseHits.length > 0) {
    findings.push({
      category: 'translationese',
      reason: `Editorial translationese: ${translationeseHits.join('; ')}`,
    });
  }

  const prHits: string[] = [];
  for (const { pattern, label } of PR_FLUFF_PATTERNS) {
    if (pattern.test(fullText)) {
      prHits.push(label);
    }
  }
  if (prHits.length > 0) {
    findings.push({
      category: 'pr-fluff',
      reason: `Low-signal PR fluff for SDE-III audience: ${prHits.join('; ')}`,
    });
  }

  const headlineWords = countEnglishWords(story.headlineEn);
  if (headlineWords > MAX_HEADLINE_WORDS_EN) {
    findings.push({
      category: 'headline-bloat',
      reason: `English headline has ${headlineWords} words (exceeds ${MAX_HEADLINE_WORDS_EN}-word SDE-III limit)`,
    });
  }

  return findings;
}

// --- Vocabulary card checks ---

const PLACEHOLDER_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /^\s*\[[^\]]+\]\s*$/, label: 'bracketed placeholder tag' },
  {
    pattern: /\[(?:brand|product|company|person|proper noun|untranslated)[^\]]*\]/i,
    label: '[Brand/Product Name] placeholder',
  },
  { pattern: /\[(?:品牌|产品|公司|人名|专有名词|未翻译)[^\]]*\]/, label: '[品牌/产品名称] placeholder' },
  { pattern: /\bnot defined in (?:the )?source(?:\s+text)?\b/i, label: '"Not defined in the source text" refusal' },
  {
    pattern: /\bno definition (?:provided|available|in (?:the )?source)\b/i,
    label: '"No definition provided" refusal',
  },
  { pattern: /\bcannot be (?:defined|determined) from (?:the )?source\b/i, label: 'source-refusal definition' },
  { pattern: /^n\/a$/i, label: 'N/A placeholder' },
  { pattern: /来源(?:文本)?中未(?:定义|提及|说明)/, label: '"来源文本中未定义" refusal' },
  { pattern: /未在来源(?:文本)?中定义/, label: '"未在来源中定义" refusal' },
  { pattern: /^暂无(?:释义|定义)$/, label: '"暂无释义" placeholder' },
];

const PROMPT_LEAKAGE_TERM_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /^fact[- ]?checks?$/i, label: 'prompt-instruction term "fact-check"' },
  { pattern: /^facts?\s+stated$/i, label: 'prompt-instruction phrase "facts stated"' },
  { pattern: /^(?:source|sources|source\s+texts?|excerpts?)$/i, label: 'prompt-wrapper meta term' },
];

const PROMPT_LEAKAGE_TEXT_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /此处保留英文(?:原名)?/, label: 'prompt-instruction note "此处保留英文原名"' },
  { pattern: /保留英文不译/, label: 'prompt-instruction note "保留英文不译"' },
  { pattern: /品牌(?:或产品)?名不翻译/, label: 'prompt-instruction note "品牌名不翻译"' },
  { pattern: /\bdo not translate brand or product names\b/i, label: 'leaked brand-translation instruction' },
  { pattern: /\bkeep (?:it|them) in english\b/i, label: 'leaked "keep them in English" instruction' },
  { pattern: /\bfact-check of your previous summary\b/i, label: 'leaked retry feedback prompt' },
];

/**
 * Domain contradiction rules catching compound-name decomposition / etymology traps
 * (e.g., ClickBench in a Quickwit query-latency story defined as "click-worthy headlines",
 * or RustBench in a compiler-throughput story defined as "iron oxidation").
 */
interface DomainMismatchRule {
  id: string;
  storyDomainPattern: RegExp;
  offDomainDefinitionPattern: RegExp;
  offDomainStoryGuardPattern: RegExp;
  description: string;
}

const DOMAIN_MISMATCH_RULES: readonly DomainMismatchRule[] = [
  {
    id: 'systems-benchmark-as-clickbait',
    storyDomainPattern:
      /\b(?:quickwit|query|queries|latency|sql|database|databases|dbms|olap|search engine|throughput|indexing)\b|查询|耗时|数据库|搜索引擎/i,
    offDomainDefinitionPattern:
      /\b(?:click-worthy|clickbait|headlines?|viral content|ad clicks?|marketing copy|generating (?:click-worthy )?(?:headlines|content|articles))\b|标题党|吸引点击的标题/i,
    offDomainStoryGuardPattern: /\b(?:click-worthy|clickbait|headline generation|ad clicks?|marketing copy)\b|标题党/i,
    description:
      'Defines a database/search/query-performance term as clickbait/headline/content generation (name-decomposition trap)',
  },
  {
    id: 'software-tool-as-metallurgy',
    storyDomainPattern:
      /\b(?:compiler|compilers|throughput|cargo|llvm|crates?|rustc|borrow checker|latency|codebase|binary|runtime|programming|benchmark)\b|编译器|吞吐量|代码/i,
    offDomainDefinitionPattern:
      /\b(?:iron oxidation|oxidizing iron|ferric oxide|metal corrosion|corroding metal|rusting of iron|steel corrosion)\b|铁氧化|金属生锈|铁锈腐蚀/i,
    offDomainStoryGuardPattern: /\b(?:iron oxidation|metallurgy|ferric oxide|metal corrosion)\b|铁氧化|金属腐蚀/i,
    description:
      'Defines a compiler/systems term via literal metallurgy/iron-oxidation etymology absent from the story (name-decomposition trap)',
  },
  {
    id: 'tech-term-as-literal-folklore-or-cutlery',
    storyDomainPattern:
      /\b(?:startup|valuation|venture|software|repository|git|source code|kernel|compiler|inference|llm|model)\b|独角兽|代码库|推理/i,
    offDomainDefinitionPattern:
      /\b(?:mythical horse|single[- ]horned horse|pronged eating utensil|tableware for eating|venomous snake|reptile species)\b|神话中的独角马|餐具叉子/i,
    offDomainStoryGuardPattern: /\b(?:mythical horse|eating utensil|tableware|reptile)\b/i,
    description:
      'Defines a software/startup term via literal animal, folklore, or kitchenware etymology absent from the story',
  },
];

const STOP_TOKENS = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'for', 'and', 'or', 'at', 'by', 'with']);

/**
 * Light morphological stemmer for anchoring checks so inflections (`Unicorn` -> `Unicorns`,
 * `academician` -> `academicians`, `Fields Medal` -> `Fields Medalists`) match cleanly
 * without allowing substring false matches like `art` in `article`.
 */
function stemEnglishToken(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith('ists') && token.length > 6) return token.slice(0, -4);
  if (token.endsWith('ist') && token.length > 5) return token.slice(0, -3);
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith('es') && token.length > 4 && /(?:s|x|z|ch|sh)es$/.test(token)) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && token.length > 3) return token.slice(0, -1);
  return token;
}

function tokenizeWords(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function isTermAnchoredInStory(term: string, storyContext: EvalStoryContext): boolean {
  const normalizedTerm = term.trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalizedTerm === '') return false;

  const englishCorpus = [
    storyContext.headlineEn,
    storyContext.summaryEn,
    ...(storyContext.excerpts?.flatMap((e) => [e.title, e.excerpt]) ?? []),
  ]
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ');

  if (englishCorpus.includes(normalizedTerm)) return true;

  const termTokens = tokenizeWords(normalizedTerm);
  if (termTokens.length === 0) {
    // Non-ASCII term: fall back to checking full bilingual corpus.
    const fullCorpus = `${englishCorpus} ${storyContext.headlineZh} ${storyContext.summaryZh}`.toLowerCase();
    return fullCorpus.includes(normalizedTerm);
  }

  const contentTokens = termTokens.filter((t) => !STOP_TOKENS.has(t));
  const requiredTokens = contentTokens.length > 0 ? contentTokens : termTokens;

  const corpusStems = new Set<string>();
  for (const tok of tokenizeWords(englishCorpus)) {
    corpusStems.add(tok);
    corpusStems.add(stemEnglishToken(tok));
  }

  return requiredTokens.every((tok) => corpusStems.has(tok) || corpusStems.has(stemEnglishToken(tok)));
}

/**
 * Curated baseline CS/AI vocabulary, elementary B1 English words, and generic corporate PR
 * terms that provide near-zero learning signal to a bilingual Senior Software Engineer (SDE-III).
 */
const TRIVIAL_SDE_TERMS = new Set([
  // Baseline AI & software engineering terms every SDE-III knows cold
  'ai',
  'artificial intelligence',
  'ml',
  'machine learning',
  'llm',
  'llms',
  'large language model',
  'large language models',
  'ai agent',
  'ai agents',
  'ai chip',
  'ai chips',
  'web app',
  'web apps',
  'mobile app',
  'mobile apps',
  'app',
  'apps',
  'group chat',
  'chat',
  'software',
  'hardware',
  'website',
  'websites',
  'internet',
  'browser',
  'database',
  'databases',
  'server',
  'servers',
  'cloud',
  'api',
  'apis',
  'code',
  'bug',
  'bugs',
  'user',
  'users',
  'data',
  // Elementary B1/B2 general words & generic business/PR filler
  'fun',
  'usable',
  'useful',
  'experiment',
  'experiments',
  'player',
  'players',
  'enterprise',
  'enterprises',
  'strategic partnership',
  'strategic partnerships',
  'global growth',
  'mathematical problem',
  'mathematical problems',
  'overcome',
  'overcame',
  'overcoming',
]);

function isTrivialForSde(term: string): boolean {
  const normalized = term.trim().toLowerCase().replace(/\s+/g, ' ');
  return TRIVIAL_SDE_TERMS.has(normalized);
}

/**
 * Deterministic per-card evaluator covering all three fields (`term`, `definitionEn`, `glossZh`)
 * against the story context. Separates factual/faithfulness/schema errors (`caught-error`)
 * from SDE-III usefulness drops (`trivial-for-sde`) and valid cards (`clean`).
 */
export function auditVocabularyCard(card: EvalVocabularyCard, storyContext: EvalStoryContext): CardAuditResult {
  const findings: VocabularyFinding[] = [];
  const trimmedTerm = card.term.trim();
  const trimmedDef = card.definitionEn.trim();
  const trimmedGloss = card.glossZh.trim();

  if (trimmedTerm === '' || trimmedDef === '' || trimmedGloss === '') {
    findings.push({
      severity: 'error',
      category: 'placeholder-definition',
      field: trimmedTerm === '' ? 'term' : trimmedDef === '' ? 'definitionEn' : 'glossZh',
      reason: 'Card has an empty term, English definition, or Chinese gloss',
    });
  }

  // 1. Placeholder / refusal definitions across definitionEn and glossZh
  for (const { pattern, label } of PLACEHOLDER_PATTERNS) {
    if (pattern.test(trimmedDef)) {
      findings.push({
        severity: 'error',
        category: 'placeholder-definition',
        field: 'definitionEn',
        reason: `English definition uses ${label} ("${trimmedDef}")`,
      });
      break;
    }
  }
  for (const { pattern, label } of PLACEHOLDER_PATTERNS) {
    if (pattern.test(trimmedGloss)) {
      findings.push({
        severity: 'error',
        category: 'placeholder-definition',
        field: 'glossZh',
        reason: `Chinese gloss uses ${label} ("${trimmedGloss}")`,
      });
      break;
    }
  }

  // 2. Prompt-instruction / meta leakage across term, definitionEn, glossZh
  for (const { pattern, label } of PROMPT_LEAKAGE_TERM_PATTERNS) {
    if (pattern.test(trimmedTerm)) {
      findings.push({
        severity: 'error',
        category: 'prompt-leakage',
        field: 'term',
        reason: `Term leaks ${label} ("${trimmedTerm}") instead of story domain vocabulary`,
      });
      break;
    }
  }
  for (const { pattern, label } of PROMPT_LEAKAGE_TEXT_PATTERNS) {
    if (pattern.test(trimmedDef)) {
      findings.push({
        severity: 'error',
        category: 'prompt-leakage',
        field: 'definitionEn',
        reason: `English definition contains ${label}`,
      });
      break;
    }
  }
  for (const { pattern, label } of PROMPT_LEAKAGE_TEXT_PATTERNS) {
    if (pattern.test(trimmedGloss)) {
      findings.push({
        severity: 'error',
        category: 'prompt-leakage',
        field: 'glossZh',
        reason: `Chinese gloss contains ${label} ("${trimmedGloss}")`,
      });
      break;
    }
  }

  // 3. Semantic / domain mismatch & compound-name decomposition heuristic
  const storyDomainCorpus = [
    storyContext.headlineEn,
    storyContext.summaryEn,
    storyContext.headlineZh,
    storyContext.summaryZh,
    ...(storyContext.excerpts?.flatMap((e) => [e.title, e.excerpt]) ?? []),
  ].join('\n');
  const cardDefCorpus = `${trimmedDef}\n${trimmedGloss}`;

  for (const rule of DOMAIN_MISMATCH_RULES) {
    if (
      rule.storyDomainPattern.test(storyDomainCorpus) &&
      rule.offDomainDefinitionPattern.test(cardDefCorpus) &&
      !rule.offDomainStoryGuardPattern.test(storyDomainCorpus)
    ) {
      findings.push({
        severity: 'error',
        category: 'semantic-mismatch',
        field: 'definitionEn',
        reason: `${rule.description}: "${trimmedTerm}" defined as "${trimmedDef}"`,
      });
      break;
    }
  }

  // 4. Unanchored / hallucinated / acronym-expanded term check
  if (trimmedTerm !== '' && !isTermAnchoredInStory(trimmedTerm, storyContext)) {
    findings.push({
      severity: 'error',
      category: 'unanchored-term',
      field: 'term',
      reason: `Term "${trimmedTerm}" does not appear in the story headline, summary, or source excerpts`,
    });
  }

  // 5. Editorial SDE-III usefulness filter
  if (trimmedTerm !== '' && isTrivialForSde(trimmedTerm)) {
    findings.push({
      severity: 'editorial',
      category: 'trivial-for-sde',
      field: 'term',
      reason: `Baseline term "${trimmedTerm}" offers low learning value for a senior software engineer (SDE-III)`,
    });
  }

  const firstError = findings.find((f) => f.severity === 'error');
  if (firstError) {
    return {
      term: card.term,
      definitionEn: card.definitionEn,
      glossZh: card.glossZh,
      verdict: 'caught-error',
      category: firstError.category,
      reason: firstError.reason,
      findings,
      checkedBy: 'deterministic',
    };
  }

  const firstEditorial = findings.find((f) => f.severity === 'editorial');
  if (firstEditorial) {
    return {
      term: card.term,
      definitionEn: card.definitionEn,
      glossZh: card.glossZh,
      verdict: 'trivial-for-sde',
      category: firstEditorial.category,
      reason: firstEditorial.reason,
      findings,
      checkedBy: 'deterministic',
    };
  }

  return {
    term: card.term,
    definitionEn: card.definitionEn,
    glossZh: card.glossZh,
    verdict: 'clean',
    category: 'clean',
    reason: 'Anchored domain/idiom term with clean English definition and Chinese gloss',
    findings: [],
    checkedBy: 'deterministic',
  };
}

function summarizeStoryAudits(stories: StoryAuditResult[]): EditionAuditSummary {
  let cleanStoryCount = 0;
  let flaggedStoryCount = 0;
  let metaSummaryStoryCount = 0;
  let editorialIssueStoryCount = 0;
  let cardCount = 0;
  let caughtErrorCount = 0;
  let trivialForSdeCount = 0;
  let cleanCardCount = 0;

  for (const story of stories) {
    const hasMeta = story.storyFindings.some((f) => f.category === 'meta-summary');
    const hasEditorial = story.storyFindings.some((f) => f.category !== 'meta-summary');
    if (hasMeta) metaSummaryStoryCount++;
    if (hasEditorial) editorialIssueStoryCount++;
    if (story.ok) {
      cleanStoryCount++;
    } else {
      flaggedStoryCount++;
    }
    for (const card of story.cards) {
      cardCount++;
      if (card.verdict === 'caught-error') {
        caughtErrorCount++;
      } else if (card.verdict === 'trivial-for-sde') {
        trivialForSdeCount++;
      } else {
        cleanCardCount++;
      }
    }
  }

  return {
    storyCount: stories.length,
    cleanStoryCount,
    flaggedStoryCount,
    metaSummaryStoryCount,
    editorialIssueStoryCount,
    cardCount,
    caughtErrorCount,
    trivialForSdeCount,
    cleanCardCount,
  };
}

/**
 * Deterministically evaluates an entire exported edition JSON across both
 * story prose quality and every vocabulary card's three fields.
 */
export function auditEdition(editionJson: EvalEditionInput): EditionAuditReport {
  const stories: StoryAuditResult[] = editionJson.stories.map((story, idx) => {
    const storyFindings = auditStoryProse(story);
    const cards = story.vocabulary.map((card) => auditVocabularyCard(card, story));
    const hasCardError = cards.some((c) => c.verdict === 'caught-error');
    return {
      storyNumber: idx + 1,
      headlineEn: story.headlineEn,
      headlineZh: story.headlineZh,
      ok: storyFindings.length === 0 && !hasCardError,
      storyFindings,
      cards,
    };
  });

  return {
    date: editionJson.date,
    mode: 'deterministic',
    summary: summarizeStoryAudits(stories),
    stories,
  };
}

// --- Live / Model-backed per-card fact-check ---

/**
 * Builds the strict per-card vocabulary fact-check prompt.
 * Carries the marker phrase "vocabulary fact-checker" in line 1 so unit-test
 * `MockLanguageModelV4` dispatchers can match it deterministically.
 */
export function buildVocabCheckPrompt(card: EvalVocabularyCard, storyContext: EvalStoryContext): string {
  const excerptBlock =
    storyContext.excerpts && storyContext.excerpts.length > 0
      ? storyContext.excerpts
          .map(
            (e, i) =>
              `Source ${i + 1}${e.source ? ` (${e.source})` : ''}\nTitle: ${e.title}\nExcerpt: ${e.excerpt || '(none)'}`,
          )
          .join('\n\n')
      : [
          `Headline (EN): ${storyContext.headlineEn}`,
          `Summary (EN): ${storyContext.summaryEn}`,
          `Headline (ZH): ${storyContext.headlineZh}`,
          `Summary (ZH): ${storyContext.summaryZh}`,
        ].join('\n');

  return [
    'You are a strict vocabulary fact-checker verifying one bilingual vocabulary card against its story context.',
    'Verify all three fields of the card (term, definitionEn, glossZh) using these rules:',
    '1. The English `term` must appear in the story context (allowing normal singular/plural inflection).',
    '2. `definitionEn` must accurately define the term IN THE SPECIFIC TECHNICAL DOMAIN of this story. Watch out for compound-name decomposition traps: NEVER accept a definition guessed by splitting a benchmark, library, or product name into everyday words (for example, "ClickBench" in a database/search story is NOT about click-worthy headlines, and "RustBench" in a compiler story is NOT about iron oxidation). If the source context does not support a specific claim about a proper-noun product/benchmark and the definition guesses wrong or contradicts the story domain, reject it.',
    '3. `glossZh` must match the same meaning in Simplified Chinese (keeping untranslated brand/product names in English is allowed, but placeholders or prompt-instruction notes are forbidden).',
    'If all three fields are valid, return ok=true, category="clean", and reason="". Otherwise return ok=false with the most specific failure category and a one-sentence reason.',
    '',
    'Story context:',
    excerptBlock,
    '',
    'Vocabulary card to verify:',
    `Term: ${card.term}`,
    `Definition (EN): ${card.definitionEn}`,
    `Gloss (ZH): ${card.glossZh}`,
  ].join('\n');
}

/**
 * Runs deterministic checks first; if the card has no deterministic `caught-error`,
 * verifies all 3 fields with the supplied `LanguageModel` (`streamText` + `Output.object`).
 */
export async function auditVocabularyCardWithModel(
  card: EvalVocabularyCard,
  storyContext: EvalStoryContext,
  options: { model: LanguageModel; abortSignal?: AbortSignal },
): Promise<CardAuditResult> {
  const deterministic = auditVocabularyCard(card, storyContext);
  if (deterministic.verdict === 'caught-error') {
    return deterministic;
  }

  let streamError: unknown;
  const result = streamText({
    model: options.model,
    output: Output.object({ schema: VocabModelVerdict }),
    prompt: buildVocabCheckPrompt(card, storyContext),
    providerOptions: { ollama: { think: false } },
    maxRetries: 0,
    abortSignal: options.abortSignal,
    onError: ({ error }) => {
      streamError = error;
    },
  });
  for await (const _partial of result.partialOutputStream) {
    // Drain the stream so `result.output` resolves cleanly on streaming mocks & Ollama.
  }
  if (streamError !== undefined) {
    throw streamError instanceof Error ? streamError : new Error(String(streamError));
  }
  const verdict = VocabModelVerdict.parse(await result.output);

  if (!verdict.ok && verdict.category !== 'clean') {
    const modelFinding: VocabularyFinding = {
      severity: 'error',
      category: verdict.category,
      field:
        verdict.category === 'bad-gloss' ? 'glossZh' : verdict.category === 'unanchored-term' ? 'term' : 'definitionEn',
      reason: verdict.reason,
    };
    return {
      term: card.term,
      definitionEn: card.definitionEn,
      glossZh: card.glossZh,
      verdict: 'caught-error',
      category: verdict.category,
      reason: verdict.reason,
      findings: [modelFinding, ...deterministic.findings],
      checkedBy: 'model',
    };
  }

  return {
    ...deterministic,
    checkedBy: 'model',
  };
}

export async function auditEditionWithModel(
  editionJson: EvalEditionInput,
  options: { model: LanguageModel; modelName?: string; abortSignal?: AbortSignal },
): Promise<EditionAuditReport> {
  const stories: StoryAuditResult[] = [];
  for (let idx = 0; idx < editionJson.stories.length; idx++) {
    const story = editionJson.stories[idx];
    if (!story) continue;
    const storyFindings = auditStoryProse(story);
    const cards: CardAuditResult[] = [];
    for (const card of story.vocabulary) {
      cards.push(await auditVocabularyCardWithModel(card, story, options));
    }
    const hasCardError = cards.some((c) => c.verdict === 'caught-error');
    stories.push({
      storyNumber: idx + 1,
      headlineEn: story.headlineEn,
      headlineZh: story.headlineZh,
      ok: storyFindings.length === 0 && !hasCardError,
      storyFindings,
      cards,
    });
  }

  return {
    date: editionJson.date,
    mode: 'live',
    modelName: options.modelName,
    summary: summarizeStoryAudits(stories),
    stories,
  };
}

/**
 * Minimal AI SDK v4 `LanguageModel` adapter for Google Gemini's REST `generateContent`
 * endpoint so `--live --provider=gemini` works out of the box without extra dependencies.
 */
export function createGeminiLanguageModel(options: {
  apiKey: string;
  modelId?: string;
  fetchImpl?: typeof fetch;
}): LanguageModel {
  const modelId = options.modelId ?? 'gemini-2.5-flash';
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  const extractPromptText = (prompt: unknown): string => {
    if (!Array.isArray(prompt)) return String(prompt);
    const chunks: string[] = [];
    for (const msg of prompt) {
      if (typeof msg !== 'object' || msg === null) continue;
      const content = (msg as { content?: unknown }).content;
      if (typeof content === 'string') {
        chunks.push(content);
      } else if (Array.isArray(content)) {
        for (const part of content) {
          if (typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string') {
            chunks.push(part.text);
          }
        }
      }
    }
    return chunks.join('\n\n');
  };

  const callGeminiJson = async (prompt: unknown, abortSignal?: AbortSignal): Promise<string> => {
    const textPrompt = `${extractPromptText(prompt)}\n\nRespond ONLY with a valid JSON object matching {"ok": boolean, "category": "clean" | "semantic-mismatch" | "unsupported-definition" | "bad-gloss" | "unanchored-term", "reason": string}.`;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': options.apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: textPrompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0,
        },
      }),
      signal: abortSignal,
    });
    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}: ${await res.text()}`);
    }
    const payload = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text =
      payload.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim() ?? '';
    if (text === '') {
      throw new Error('Gemini API returned empty content');
    }
    return text;
  };

  return {
    specificationVersion: 'v4',
    provider: 'google.generative-ai',
    modelId,
    supportedUrls: {},
    async doGenerate(callOptions) {
      const text = await callGeminiJson(callOptions.prompt, callOptions.abortSignal);
      return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: undefined, text: undefined, reasoning: undefined },
        },
        warnings: [],
      };
    },
    async doStream(callOptions) {
      const text = await callGeminiJson(callOptions.prompt, callOptions.abortSignal);
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 'g1' },
            { type: 'text-delta', id: 'g1', delta: text },
            { type: 'text-end', id: 'g1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: undefined },
              usage: {
                inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: undefined, text: undefined, reasoning: undefined },
              },
            },
          ],
        }),
      };
    },
  };
}

/**
 * Resolves the live evaluation `LanguageModel` (Ollama or Google Gemini), loading
 * `~/Library/Application Support/newsroom/secrets.env` first when present with safe permissions.
 */
export function loadLiveModel(options?: {
  provider?: 'auto' | 'ollama' | 'gemini';
  modelName?: string;
  secretsFile?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): { model: LanguageModel; modelName: string; provider: 'ollama' | 'gemini' } {
  const secretsFile = options?.secretsFile ?? DEFAULT_SECRETS_FILE;
  if (!options?.env && existsSync(secretsFile)) {
    if ((statSync(secretsFile).mode & 0o077) !== 0) {
      throw new Error(`${secretsFile} is accessible by group/other users; chmod 600 it before --live evaluation`);
    }
    process.loadEnvFile(secretsFile);
  }
  const env = options?.env ?? process.env;
  const geminiKey = env.GEMINI_API_KEY ?? env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.GOOGLE_API_KEY;
  const requestedProvider = options?.provider ?? 'auto';

  const resolvedProvider: 'ollama' | 'gemini' =
    requestedProvider === 'auto' ? (geminiKey ? 'gemini' : 'ollama') : requestedProvider;

  if (resolvedProvider === 'gemini') {
    if (!geminiKey) {
      throw new Error(
        `Gemini provider requested, but GEMINI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY was not found in ${secretsFile} or environment`,
      );
    }
    const modelName = options?.modelName ?? env.GEMINI_MODEL ?? 'gemini-2.5-flash';
    return {
      model: createGeminiLanguageModel({ apiKey: geminiKey, modelId: modelName, fetchImpl: options?.fetchImpl }),
      modelName,
      provider: 'gemini',
    };
  }

  const modelName = options?.modelName ?? env.NEWSROOM_EVAL_MODEL ?? env.NEWSROOM_MODEL ?? 'newsroom-qwen';
  return {
    model: ollama(modelName),
    modelName,
    provider: 'ollama',
  };
}

// --- Markdown report formatter ---

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function pct(part: number, total: number): string {
  if (total === 0) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

/**
 * Formats an `EditionAuditReport` as clean GitHub-Flavored Markdown with
 * summary metrics, story-level findings, and the complete per-card table.
 */
export function formatAuditMarkdown(report: EditionAuditReport): string {
  const { summary } = report;
  const modeLabel =
    report.mode === 'live' ? `live (${report.modelName ?? 'model'})` : 'deterministic (heuristic + schema guards)';

  const lines: string[] = [
    `# Edition Quality & Vocabulary Audit — ${report.date}`,
    '',
    '## Summary Metrics',
    '',
    `- **Evaluation mode:** ${modeLabel}`,
    `- **Stories audited:** ${summary.storyCount} (${summary.cleanStoryCount} clean, ${summary.flaggedStoryCount} flagged)`,
    `- **Story meta-summary / empty-source slop:** ${summary.metaSummaryStoryCount} of ${summary.storyCount} (${pct(summary.metaSummaryStoryCount, summary.storyCount)})`,
    `- **Story editorial prose issues (SDE-III bar):** ${summary.editorialIssueStoryCount} of ${summary.storyCount} (${pct(summary.editorialIssueStoryCount, summary.storyCount)})`,
    `- **Vocabulary cards audited:** ${summary.cardCount}`,
    `  - \`caught-error\` (factual / placeholder / prompt-leakage / unanchored): **${summary.caughtErrorCount}** (${pct(summary.caughtErrorCount, summary.cardCount)})`,
    `  - \`trivial-for-sde\` (baseline CS / everyday filler): **${summary.trivialForSdeCount}** (${pct(summary.trivialForSdeCount, summary.cardCount)})`,
    `  - \`clean\` (anchored domain/idiom vocabulary): **${summary.cleanCardCount}** (${pct(summary.cleanCardCount, summary.cardCount)})`,
    '',
    '## Story-Level Findings',
    '',
  ];

  const storiesWithProseIssues = report.stories.filter((s) => s.storyFindings.length > 0);
  if (storiesWithProseIssues.length === 0) {
    lines.push('None — all stories passed meta-summary and SDE-III editorial prose checks.', '');
  } else {
    lines.push('| Story # | Story Headline | Category | Finding |', '|---|---|---|---|');
    for (const story of storiesWithProseIssues) {
      for (const finding of story.storyFindings) {
        lines.push(
          `| ${story.storyNumber} | ${escapeTableCell(story.headlineEn)} | \`${finding.category}\` | ${escapeTableCell(finding.reason)} |`,
        );
      }
    }
    lines.push('');
  }

  lines.push(
    '## Per-Card Vocabulary Audit',
    '',
    '| Story # | Story Headline | Term | Verdict | Category | Reason |',
    '|---|---|---|---|---|---|',
  );

  for (const story of report.stories) {
    for (const card of story.cards) {
      lines.push(
        `| ${story.storyNumber} | ${escapeTableCell(story.headlineEn)} | \`${escapeTableCell(card.term)}\` | \`${card.verdict}\` | \`${card.category}\` | ${escapeTableCell(card.reason)} |`,
      );
    }
  }
  lines.push('');

  return lines.join('\n');
}

// --- CLI Runner ---

interface CliArgs {
  inputPath: string;
  live: boolean;
  provider: 'auto' | 'ollama' | 'gemini';
  modelName?: string;
  format: 'markdown' | 'json';
  outPath?: string;
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  let inputPath: string | undefined;
  let live = false;
  let provider: 'auto' | 'ollama' | 'gemini' = 'auto';
  let modelName: string | undefined;
  let format: 'markdown' | 'json' = 'markdown';
  let outPath: string | undefined;

  for (const arg of argv) {
    if (arg === '--live') {
      live = true;
    } else if (arg.startsWith('--provider=')) {
      const val = arg.slice('--provider='.length);
      if (val !== 'auto' && val !== 'ollama' && val !== 'gemini') {
        throw new Error(`Invalid --provider="${val}" (expected auto, ollama, or gemini)`);
      }
      provider = val;
    } else if (arg.startsWith('--model=')) {
      modelName = arg.slice('--model='.length);
      if (!modelName) throw new Error('--model requires a non-empty value');
    } else if (arg.startsWith('--format=')) {
      const val = arg.slice('--format='.length);
      if (val !== 'markdown' && val !== 'json') {
        throw new Error(`Invalid --format="${val}" (expected markdown or json)`);
      }
      format = val;
    } else if (arg.startsWith('--out=')) {
      outPath = arg.slice('--out='.length);
      if (!outPath) throw new Error('--out requires a non-empty file path');
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown flag "${arg}"`);
    } else if (!inputPath) {
      inputPath = arg;
    } else {
      throw new Error(`Unexpected positional argument "${arg}"`);
    }
  }

  if (!inputPath) {
    throw new Error(
      'Usage: eval-edition <edition.json> [--live] [--provider=auto|ollama|gemini] [--model=<id>] [--format=markdown|json] [--out=<file>]',
    );
  }

  return { inputPath, live, provider, modelName, format, outPath };
}

async function runCli(argv: readonly string[]): Promise<void> {
  const opts = parseCliArgs(argv);
  const raw = readFileSync(resolve(opts.inputPath), 'utf8');
  const edition = parseEditionJson(raw);

  let report: EditionAuditReport;
  if (opts.live) {
    const live = loadLiveModel({ provider: opts.provider, modelName: opts.modelName });
    report = await auditEditionWithModel(edition, {
      model: live.model,
      modelName: `${live.provider}:${live.modelName}`,
    });
  } else {
    report = auditEdition(edition);
  }

  const output = opts.format === 'json' ? `${JSON.stringify(report, null, 2)}\n` : formatAuditMarkdown(report);
  if (opts.outPath) {
    writeFileSync(resolve(opts.outPath), output, 'utf8');
  } else {
    process.stdout.write(output);
  }
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(entryArg).href) {
  runCli(process.argv.slice(2)).catch((err: unknown) => {
    console.error(`eval-edition: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

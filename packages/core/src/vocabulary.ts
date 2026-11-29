// The vocabulary half of the self-check (design Section 9, P1). Pure: the
// deterministic rules, the model verdict schema and the card states. The
// `checkVocabulary` activity does the I/O.
import { z } from 'zod';
import type { VocabularyItem } from './summary.ts';

/**
 * A card's stored state. Only 'passed' cards are published, and only they are
 * eligible for later use (the podcast's word of the day). 'unchecked' means the
 * checker never gave a verdict: it is treated like 'failed' by readers (fail
 * closed, as the Step 8 story check does) and kept distinct so the report can
 * say why.
 */
export type VocabularyStatus = 'passed' | 'failed' | 'unchecked';

/** One card kept out of the edition, for the workflow result and the report. */
export interface DroppedVocabulary {
  storyId: number;
  /** Absent when the check itself did not run, so no single card is at fault. */
  term?: string;
  status: Exclude<VocabularyStatus, 'passed'>;
  reason: string;
}

/**
 * The model's answer, one entry per card. Field order is deliberate: a small
 * model writes `reason` before `ok`, so the verdict follows the reasoning.
 */
export const VocabularyCheck = z.object({
  cards: z.array(
    z.object({
      n: z.number().int().describe('The card number being judged'),
      isName: z
        .boolean()
        .describe('True if the term names a product, company, model, benchmark, dataset, project or person'),
      reason: z.string().describe('One short sentence explaining the verdict'),
      ok: z.boolean().describe('True only if the card passes every rule'),
    }),
  ),
});
export type VocabularyCheck = z.infer<typeof VocabularyCheck>;

/** Text that admits the card has no real definition, in either language. */
const PLACEHOLDER = [
  /\[[^\]]*(?:name|term|brand|product|名称|术语)[^\]]*\]/i,
  /\bnot (?:defined|specified|stated|provided|explained|described)\b/i,
  /^\s*(?:n\/?a|none|unknown|tbd)\s*\.?\s*$/i,
  /未(?:定义|说明|提供|提及)/,
];

/** Text about the summarizing task or its inputs rather than about the term. */
const SOURCE_TALK = [
  /\bsource (?:text|excerpt|material)\b/i,
  /\bexcerpts?\b/i,
  /\bin the (?:provided |given )?(?:sources?|text)\b/i,
  /来源文本|摘录|文中(?:陈述|定义)|此处保留/,
];

/**
 * Words the summarizing prompt itself uses. On 2026-11-27 the model made cards
 * for "fact-check", "source" and "facts stated" from the prompt, not the news.
 * Such a card is only rejected when the story's sources never use the term.
 */
const PROMPT_WORDS = new Set(['fact-check', 'fact check', 'source', 'sources', 'facts stated', 'excerpt', 'summary']);

/** Whether two cards carry the same text, so that a verdict on one speaks for the other. */
export function isSameCard(a: VocabularyItem, b: VocabularyItem): boolean {
  return a.term === b.term && a.definitionEn === b.definitionEn && a.glossZh === b.glossZh;
}

const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase();

/**
 * Deterministic card rules, run before the model. Returns the reason a card
 * fails, or undefined when the rules have nothing against it. Deliberately
 * narrow: whether a definition is true is the model's question, not a pattern's.
 *
 * `earlier` holds the terms of the cards before this one in the same story;
 * `sourceText` is the story's titles and excerpts.
 */
export function vocabularyRuleProblem(
  card: VocabularyItem,
  { earlier, sourceText }: { earlier: readonly string[]; sourceText: string },
): string | undefined {
  const fields = [card.term, card.definitionEn, card.glossZh];
  if (fields.some((f) => PLACEHOLDER.some((p) => p.test(f)))) return 'placeholder instead of a definition';
  if ([card.definitionEn, card.glossZh].some((f) => SOURCE_TALK.some((p) => p.test(f)))) {
    return 'describes the source material instead of the term';
  }
  const term = normalize(card.term);
  if (PROMPT_WORDS.has(term) && !normalize(sourceText).includes(term)) {
    return "a word from the writer's instructions, not from the story";
  }
  if (normalize(card.definitionEn).replace(/[.。]$/, '') === term) return 'definition only repeats the term';
  if (earlier.some((t) => normalize(t) === term)) return 'duplicate of an earlier card';
  return undefined;
}

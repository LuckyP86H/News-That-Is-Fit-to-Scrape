import { z } from 'zod';

/** Bump when the summarization prompt changes: summaries are keyed on (story, prompt version). */
export const PROMPT_VERSION = 'v2';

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
  vocabulary: z
    .array(VocabularyItem)
    .min(3)
    .max(5)
    .describe('3-5 key terms from the story, each with an English definition and a Chinese gloss'),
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
  })
  // A verdict must agree with itself: ok=true with problems listed would
  // publish a summary the checker flagged, and ok=false with no problems
  // would re-summarize with empty feedback. Rejecting the inconsistent
  // verdict at parse time makes the check activity retry instead.
  .refine((v) => (v.ok ? v.problems.length === 0 : v.problems.length > 0), {
    message: 'ok must be true exactly when problems is empty',
  });
export type SummaryCheck = z.infer<typeof SummaryCheck>;

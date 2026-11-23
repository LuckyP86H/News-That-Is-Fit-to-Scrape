import { z } from 'zod';

/** Bump when the summarization prompt changes: summaries are keyed on (story, prompt version). */
export const PROMPT_VERSION = 'v1';

export const StorySummary = z.object({
  headlineEn: z.string().min(1).describe('English headline, at most 12 words'),
  summaryEn: z.string().min(1).describe('English summary, at most 80 words, only facts from the sources'),
  headlineZh: z.string().min(1).describe('中文标题'),
  summaryZh: z.string().min(1).describe('中文摘要，最多 120 个汉字，只用来源中的事实'),
});
export type StorySummary = z.infer<typeof StorySummary>;

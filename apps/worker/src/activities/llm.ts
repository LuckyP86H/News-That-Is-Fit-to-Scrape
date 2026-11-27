import {
  type AiRelevanceVerdict,
  PROMPT_VERSION,
  parseAiRelevance,
  StorySummary,
  SummaryCheck,
  sourceMaterialProblems,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { Output, streamText } from 'ai';
import { and, eq, sql } from 'drizzle-orm';
import type { ActivityDeps } from './deps.ts';

export interface SummarizeResult {
  storyId: number;
  skipped: boolean;
}

type ArticleExcerpt = { title: string; excerpt: string; source: string };

function formatSources(articles: ArticleExcerpt[]): string {
  return articles
    .map((a, i) => `Source ${i + 1} (${a.source})\nTitle: ${a.title}\nExcerpt: ${a.excerpt || '(none)'}`)
    .join('\n\n');
}

function buildPrompt(articles: ArticleExcerpt[], feedback?: string): string {
  const parts = [
    'You write a daily AI news digest in English and Simplified Chinese.',
    'Summarize the story below. Use only facts stated in the sources; do not add opinions, predictions or background knowledge.',
    'If the sources disagree, say so briefly.',
    'Also list 3-5 vocabulary items: key English terms that appear in the sources, each with a short English definition and a Chinese gloss. Do not translate brand or product names in the Chinese text; keep them in English.',
    '',
    formatSources(articles),
  ];
  if (feedback) {
    parts.push(
      '',
      'A fact-check of your previous summary of this story found problems. Write a corrected summary that fixes every problem below, still using only facts stated in the sources:',
      feedback,
    );
  }
  return parts.join('\n');
}

/**
 * The Step 8 self-check prompt. Deliberately strict: the checker must not give
 * the summary the benefit of the doubt — a claim counts as supported only when
 * the excerpts state it. The word "fact-checker" in the first line is also the
 * marker the test mocks dispatch on.
 */
function buildCheckPrompt(
  articles: ArticleExcerpt[],
  summary: { headlineEn: string; summaryEn: string; headlineZh: string; summaryZh: string },
): string {
  return [
    'You are a strict fact-checker verifying a news summary against its sources.',
    'Check every factual claim in the summary below — numbers, names, dates, products, quotes and events, in both the English and the Chinese text. A claim is supported only if the excerpts state it directly; background knowledge and plausible inference do NOT count as support.',
    'If every claim is supported, answer ok=true with an empty problems list. Otherwise answer ok=false and list each unsupported or invented claim in problems, quoting or paraphrasing the claim itself.',
    '',
    'Excerpts:',
    formatSources(articles),
    '',
    'Summary to verify:',
    `Headline (EN): ${summary.headlineEn}`,
    `Summary (EN): ${summary.summaryEn}`,
    `Headline (ZH): ${summary.headlineZh}`,
    `Summary (ZH): ${summary.summaryZh}`,
  ].join('\n');
}

/** The Step 10 relevance prompt. The marker phrase "relevance filter" is what test mocks dispatch on. */
function buildRelevancePrompt(title: string, excerpt: string): string {
  return [
    'You are a Hacker News relevance filter for an AI news digest.',
    'Is this story about AI? "AI" means artificial intelligence, machine learning, large language models, or the companies and research labs building them, as the story\'s main subject — not a passing mention.',
    'Answer with exactly one word: yes or no.',
    '',
    `Title: ${title}`,
    `Excerpt: ${excerpt || '(none)'}`,
  ].join('\n');
}

export interface HackerNewsRelevanceResult {
  articleId: number;
  verdict: AiRelevanceVerdict;
  /** True only on a clear 'yes'. 'no' and 'ambiguous' both exclude the article. */
  isAi: boolean;
}

export function llmActivities(deps: ActivityDeps) {
  const { db } = deps;

  const articlesForStory = (storyId: number): ArticleExcerpt[] =>
    db
      .select({ title: schema.articles.title, excerpt: schema.articles.excerpt, source: schema.sources.name })
      .from(schema.storyArticles)
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
      .where(eq(schema.storyArticles.storyId, storyId))
      .all()
      .slice(0, 6); // keep the prompt well inside the model's context

  return {
    /**
     * Writes the bilingual summary of one story. Idempotent per (story, prompt version): a retry after a crash,
     * or a second run, skips stories that already have a summary. Heartbeats while the model streams.
     *
     * Step 8: when `feedback` is given (the self-check rejected the previous summary), the stored
     * summary is deleted first and regenerated with the checker's problems appended to the prompt —
     * the one re-summarize attempt the storyWorkflow child allows before giving up on the story.
     */
    async summarizeStory({
      storyId,
      promptVersion = PROMPT_VERSION,
      feedback,
    }: {
      storyId: number;
      promptVersion?: string;
      feedback?: string;
    }): Promise<SummarizeResult> {
      if (feedback) {
        db.delete(schema.summaries)
          .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
          .run();
      }
      const done = db
        .select({ storyId: schema.summaries.storyId })
        .from(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .get();
      if (done) return { storyId, skipped: true };

      const articles = articlesForStory(storyId);

      const ctx = Context.current();
      const started = Date.now();
      let ok = false;
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      try {
        const result = streamText({
          model: deps.model,
          output: Output.object({ schema: StorySummary }),
          prompt: buildPrompt(articles, feedback),
          providerOptions: { ollama: { think: false } },
          abortSignal: ctx.cancellationSignal,
        });
        let partials = 0;
        for await (const _partial of result.partialOutputStream) {
          partials++;
          ctx.heartbeat({ partials }); // the SDK throttles these; they prove the activity is alive
        }
        const summary = StorySummary.parse(await result.output);
        db.insert(schema.summaries)
          .values({ storyId, promptVersion, model: deps.modelName, ...summary })
          .onConflictDoNothing()
          .run();
        ok = true;
        // Usage is bookkeeping: if the provider can't report it, keep the saved summary and log null tokens.
        try {
          const u = await result.usage;
          usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
        } catch {
          usage = {};
        }
        return { storyId, skipped: false };
      } finally {
        db.insert(schema.llmCalls)
          .values({
            storyId,
            purpose: 'summarize',
            model: deps.modelName,
            inputTokens: usage.inputTokens ?? null,
            outputTokens: usage.outputTokens ?? null,
            ms: Date.now() - started,
            ok,
            workflowId: ctx.info.workflowExecution?.workflowId ?? null,
          })
          .run();
      }
    },

    /**
     * Step 10: the cheap "is this about AI?" check for one Hacker News
     * candidate article, on the llm queue like every model call. The verdict
     * is recorded in `hn_verdicts`, keyed by the article's canonical URL,
     * and the article itself is NEVER deleted — for any verdict, including
     * 'yes'. What a verdict means is decided downstream, not here:
     * `listHackerNewsArticleIds` only offers articles with no verdict row
     * (so a checked item is never re-checked while it sits on the top
     * list), and `clusterStories` admits an HN-owned article only when its
     * verdict is 'yes' — first-party articles are never gated by verdicts,
     * so a 'no' recorded while Hacker News happened to own a URL can do a
     * first-party article that later takes the URL over no harm. Every call
     * is recorded in `llm_calls` with purpose 'hn-filter' (storyId null:
     * the article is not a story yet). A missing article is a no-op 'no'
     * and writes no verdict row — no URL is known for it.
     */
    async checkHackerNewsArticle({ articleId }: { articleId: number }): Promise<HackerNewsRelevanceResult> {
      const article = db.select().from(schema.articles).where(eq(schema.articles.id, articleId)).get();
      if (!article) return { articleId, verdict: 'no', isAi: false };
      const ctx = Context.current();
      const started = Date.now();
      let ok = false;
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      try {
        const result = streamText({
          model: deps.model,
          prompt: buildRelevancePrompt(article.title, article.excerpt),
          providerOptions: { ollama: { think: false } },
          abortSignal: ctx.cancellationSignal,
        });
        let partials = 0;
        for await (const _partial of result.textStream) {
          partials++;
          ctx.heartbeat({ partials });
        }
        const verdict = parseAiRelevance(await result.text);
        ok = true;
        try {
          const u = await result.usage;
          usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
        } catch {
          usage = {};
        }
        const isAi = verdict === 'yes';
        // Upsert the verdict (a re-check refreshes it and its timestamp).
        // `checkedAt` is set with the schema default's own expression, so a
        // refreshed row carries a fresh database-clock timestamp.
        db.insert(schema.hnVerdicts)
          .values({ canonicalUrl: article.canonicalUrl, verdict })
          .onConflictDoUpdate({
            target: schema.hnVerdicts.canonicalUrl,
            set: { verdict, checkedAt: sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))` },
          })
          .run();
        return { articleId, verdict, isAi };
      } finally {
        db.insert(schema.llmCalls)
          .values({
            storyId: null,
            purpose: 'hn-filter',
            model: deps.modelName,
            inputTokens: usage.inputTokens ?? null,
            outputTokens: usage.outputTokens ?? null,
            ms: Date.now() - started,
            ok,
            workflowId: ctx.info.workflowExecution?.workflowId ?? null,
          })
          .run();
      }
    },

    /**
     * Deletes a story's stored summary. The storyWorkflow child calls this when the self-check
     * fails for the second time: the story is skipped, and a skipped story must have no summary
     * row — that is what keeps it out of the rendered edition, exactly like a story whose
     * summarizeStory kept failing before Step 8.
     */
    async discardSummary({
      storyId,
      promptVersion = PROMPT_VERSION,
    }: {
      storyId: number;
      promptVersion?: string;
    }): Promise<void> {
      db.delete(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .run();
    },

    /**
     * The Step 8 self-check: asks the same model, with a strict fact-checker prompt, whether the
     * story's stored summary mentions only facts stated in the story's excerpts. Read-only on the
     * summary itself — the child workflow decides what a failed check means (one re-summarize with
     * this verdict's problems as feedback, then the story is skipped). Records an `llm_calls` row
     * with purpose 'check', like `summarizeStory` does for 'summarize'. A story with no stored
     * summary fails the check with that as its only problem (the child never calls this after a
     * failed summarize, so reaching that case means the summary vanished — failing closed is right).
     */
    async checkSummary({
      storyId,
      promptVersion = PROMPT_VERSION,
    }: {
      storyId: number;
      promptVersion?: string;
    }): Promise<SummaryCheck> {
      const summary = db
        .select({
          headlineEn: schema.summaries.headlineEn,
          summaryEn: schema.summaries.summaryEn,
          headlineZh: schema.summaries.headlineZh,
          summaryZh: schema.summaries.summaryZh,
        })
        .from(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .get();
      if (!summary) return { ok: false, problems: [`no summary stored for story ${storyId}`] };
      // LEARNING.md proposal 1: a summary that describes its own source
      // material ("the excerpt contains no text") fails without a model
      // call — the model check cannot catch it, since such a summary is
      // faithful to an empty excerpt. No llm_calls row: nothing was called.
      const metaProblems = sourceMaterialProblems(summary);
      if (metaProblems.length > 0) return { ok: false, problems: metaProblems };

      const articles = articlesForStory(storyId);
      const ctx = Context.current();
      const started = Date.now();
      let ok = false;
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      try {
        const result = streamText({
          model: deps.model,
          output: Output.object({ schema: SummaryCheck }),
          prompt: buildCheckPrompt(articles, summary),
          providerOptions: { ollama: { think: false } },
          abortSignal: ctx.cancellationSignal,
        });
        let partials = 0;
        for await (const _partial of result.partialOutputStream) {
          partials++;
          ctx.heartbeat({ partials });
        }
        const verdict = SummaryCheck.parse(await result.output);
        ok = true;
        try {
          const u = await result.usage;
          usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
        } catch {
          usage = {};
        }
        return verdict;
      } finally {
        db.insert(schema.llmCalls)
          .values({
            storyId,
            purpose: 'check',
            model: deps.modelName,
            inputTokens: usage.inputTokens ?? null,
            outputTokens: usage.outputTokens ?? null,
            ms: Date.now() - started,
            ok,
            workflowId: ctx.info.workflowExecution?.workflowId ?? null,
          })
          .run();
      }
    },
  };
}

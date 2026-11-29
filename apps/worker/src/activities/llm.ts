import {
  type AiRelevanceVerdict,
  AUDIENCE_PROFILE,
  PROMPT_VERSION,
  parseAiRelevance,
  StorySummary,
  SummaryCheck,
  sourceMaterialProblems,
  type VocabularyCardProblem,
  type VocabularyItem,
  vocabularyCardProblems,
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
    'You are a senior technology editor writing a bilingual daily AI news digest in English and Simplified Chinese.',
    AUDIENCE_PROFILE,
    '',
    'Editorial rules:',
    '- Summarize ONLY facts stated in the sources below: concrete actors, numbers, benchmarks, mechanisms, and outcomes. Do not add unstated background knowledge, speculation, opinions, inflated filler, or PR slogans. If the sources disagree, state the disagreement briefly.',
    '- Write directly about the news itself. Never use meta-phrases such as "According to the source", "The excerpt states", or "as stated in the article title", and never mention missing excerpts or thin text.',
    '- Populate `category` (`models`, `agents`, `chips`, `open-source`, `industry`, `research`, or `policy`) and `significance` (`lead` for major frontier/industry shifts, `notable` for substantive developments, `brief` for minor updates or thin single-link items).',
    '- Populate `whyItMattersEn` and `whyItMattersZh` with 1 concise sentence explaining the concrete technical or industry significance ONLY when directly supported by the sources; emit `""` for both when sources are thin or title-only.',
    '- Write native, idiomatic Simplified Chinese journalism in `headlineZh` and `summaryZh`: use active voice and natural Chinese syntax rather than stiff translationese. Keep brand, company, and product/model names in English directly in the sentence without parenthetical translator notes (never add notes like "此处保留英文原名").',
    '- Select 0-4 `vocabulary` cards (`[]` if the sources are thin or contain no specialized terms): choose only specialized research, engineering, benchmark, policy, or domain terms grounded in the sources. Never output placeholder text, and never guess a product or benchmark meaning by decomposing its name (for example, never infer "click-worthy headlines" from "Click" in "ClickBench") when the sources do not define it.',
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

function formatVocabularyForCheck(cards: readonly VocabularyItem[]): string {
  if (cards.length === 0) return '(none)';
  return cards.map((c, i) => `${i + 1}. ${c.term} — EN: ${c.definitionEn} | ZH: ${c.glossZh}`).join('\n');
}

/**
 * The Step 8 + P1 self-check prompt. `ok` and `problems` judge ONLY the story's
 * headlines and summaries; vocabulary cards are verified separately and reported
 * in `vocabularyProblems` so bad cards can be pruned without dropping the story.
 * The word "fact-checker" in the first line is the marker test mocks dispatch on.
 */
function buildCheckPrompt(
  articles: ArticleExcerpt[],
  summary: { headlineEn: string; summaryEn: string; headlineZh: string; summaryZh: string },
  vocabulary: readonly VocabularyItem[],
): string {
  return [
    'You are a strict fact-checker verifying a news summary and its vocabulary cards against its sources.',
    '1. Summary verification (`ok` and `problems`): Judge ONLY `Headline (EN)`, `Summary (EN)`, `Headline (ZH)`, and `Summary (ZH)` — numbers, names, dates, products, quotes, and events in both languages. Faithful paraphrases and concise syntheses of stated facts count as supported; unstated background knowledge and invented claims do NOT. If every claim in the headlines and summaries is supported by the excerpts, set `ok=true` with an empty `problems` list. Otherwise set `ok=false` and list each unsupported or invented claim in `problems`.',
    '2. Vocabulary verification (`vocabularyProblems`): Separately verify each vocabulary card (`term`, `definitionEn`, and `glossZh`) against the excerpts. Standard dictionary or technical definitions of general concepts/idioms (`export controls`, `self-hosting`, `fork`, `eerie silence`) are valid when faithful to how the excerpts use the term and free of unstated event claims. However, proper-noun benchmarks, models, or products (`ClickBench`, `Quickwit`, `Hy3D`) MUST NOT be guessed from their name when the excerpts do not state what they are (e.g., defining "ClickBench" as "click-worthy headlines" when the excerpts discuss Quickwit query latency). List any card in `vocabularyProblems` (`[{ term, reason }]`) that contradicts the excerpts, guesses a proper noun from surface etymology, invents event-specific claims, uses placeholder text, or mismatches between `definitionEn` and `glossZh` — WITHOUT setting `ok=false`!',
    '',
    'Excerpts:',
    formatSources(articles),
    '',
    'Summary to verify:',
    `Headline (EN): ${summary.headlineEn}`,
    `Summary (EN): ${summary.summaryEn}`,
    `Headline (ZH): ${summary.headlineZh}`,
    `Summary (ZH): ${summary.summaryZh}`,
    '',
    'Vocabulary cards to verify:',
    formatVocabularyForCheck(vocabulary),
  ].join('\n');
}

function termKey(term: string): string {
  return term.trim().replace(/\s+/g, ' ').toLowerCase();
}

function mergeVocabularyProblems(
  detProblems: readonly VocabularyCardProblem[],
  modelProblems: readonly VocabularyCardProblem[],
): VocabularyCardProblem[] {
  const byTerm = new Map<string, VocabularyCardProblem>();
  for (const p of detProblems) {
    const key = termKey(p.term);
    if (!byTerm.has(key)) {
      byTerm.set(key, { term: p.term, reason: p.reason });
    }
  }
  for (const p of modelProblems) {
    const key = termKey(p.term);
    if (!byTerm.has(key)) {
      byTerm.set(key, { term: p.term, reason: p.reason });
    }
  }
  return [...byTerm.values()];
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
          .values({
            storyId,
            promptVersion,
            model: deps.modelName,
            headlineEn: summary.headlineEn,
            summaryEn: summary.summaryEn,
            headlineZh: summary.headlineZh,
            summaryZh: summary.summaryZh,
            category: summary.category ?? 'industry',
            significance: summary.significance ?? 'notable',
            whyItMattersEn: summary.whyItMattersEn ?? '',
            whyItMattersZh: summary.whyItMattersZh ?? '',
            vocabulary: summary.vocabulary,
          })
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
     * The Step 8 + P1 self-check: asks the model, with a strict fact-checker prompt, whether the
     * story's stored summary mentions only facts stated in the story's excerpts, and verifies each
     * vocabulary card deterministically and via the model. When `ok` is false, the stored summary
     * is left untouched (read-only) so the child workflow can re-summarize with feedback or discard.
     * When `ok` is true, item-level verdicts are persisted to `vocabularyVerdicts` and failing cards
     * are pruned from `vocabulary` so the story publishes with only verified cards.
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
          vocabulary: schema.summaries.vocabulary,
          vocabularyVerdicts: schema.summaries.vocabularyVerdicts,
        })
        .from(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .get();
      if (!summary) return { ok: false, problems: [`no summary stored for story ${storyId}`], vocabularyProblems: [] };
      // LEARNING.md proposal 1: a summary that describes its own source
      // material ("the excerpt contains no text") fails without a model
      // call — the model check cannot catch it, since such a summary is
      // faithful to an empty excerpt. No llm_calls row: nothing was called.
      const metaProblems = sourceMaterialProblems(summary);
      if (metaProblems.length > 0) return { ok: false, problems: metaProblems, vocabularyProblems: [] };

      const originalCards: VocabularyItem[] =
        summary.vocabularyVerdicts.length > 0
          ? summary.vocabularyVerdicts.map(({ term, definitionEn, glossZh }) => ({ term, definitionEn, glossZh }))
          : summary.vocabulary;

      const articles = articlesForStory(storyId);
      const detVocabProblems = vocabularyCardProblems(originalCards, {
        headlineEn: summary.headlineEn,
        summaryEn: summary.summaryEn,
        sourceText: formatSources(articles),
      });

      const ctx = Context.current();
      const started = Date.now();
      let ok = false;
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      try {
        const result = streamText({
          model: deps.model,
          output: Output.object({ schema: SummaryCheck }),
          prompt: buildCheckPrompt(articles, summary, originalCards),
          providerOptions: { ollama: { think: false } },
          abortSignal: ctx.cancellationSignal,
        });
        let partials = 0;
        for await (const _partial of result.partialOutputStream) {
          partials++;
          ctx.heartbeat({ partials });
        }
        const modelVerdict = SummaryCheck.parse(await result.output);
        const mergedVocabProblems = mergeVocabularyProblems(detVocabProblems, modelVerdict.vocabularyProblems);

        if (modelVerdict.ok) {
          const badByTerm = new Map<string, string>();
          const duplicateOnlyTerms = new Set<string>();
          const modelBadKeys = new Set(modelVerdict.vocabularyProblems.map((p) => termKey(p.term)));
          for (const p of mergedVocabProblems) {
            const key = termKey(p.term);
            badByTerm.set(key, p.reason);
            if (p.reason.startsWith('Duplicate vocabulary term ') && !modelBadKeys.has(key)) {
              duplicateOnlyTerms.add(key);
            }
          }

          const seenCards = new Set<string>();
          const vocabularyVerdicts = originalCards.map((card) => {
            const key = termKey(card.term);
            const isDup = seenCards.has(key);
            seenCards.add(key);
            const badReason = badByTerm.get(key);
            const failed = duplicateOnlyTerms.has(key) ? isDup : badReason !== undefined;
            return {
              term: card.term,
              definitionEn: card.definitionEn,
              glossZh: card.glossZh,
              passed: !failed,
              ...(failed && badReason ? { reason: badReason } : {}),
            };
          });
          const passedVocabulary = vocabularyVerdicts
            .filter((v) => v.passed)
            .map(({ term, definitionEn, glossZh }) => ({ term, definitionEn, glossZh }));

          db.update(schema.summaries)
            .set({
              vocabulary: passedVocabulary,
              vocabularyVerdicts,
            })
            .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
            .run();
        }

        ok = true;
        try {
          const u = await result.usage;
          usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
        } catch {
          usage = {};
        }
        return {
          ok: modelVerdict.ok,
          problems: modelVerdict.problems,
          vocabularyProblems: mergedVocabProblems,
        };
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

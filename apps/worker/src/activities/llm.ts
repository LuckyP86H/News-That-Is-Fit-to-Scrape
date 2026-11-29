import {
  type AiRelevanceVerdict,
  type DroppedVocabulary,
  isSameCard,
  PROMPT_VERSION,
  parseAiRelevance,
  StorySummary,
  SummaryCheck,
  sourceMaterialProblems,
  VocabularyCheck,
  type VocabularyItem,
  vocabularyRuleProblem,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { Output, streamText } from 'ai';
import { and, asc, eq, sql } from 'drizzle-orm';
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

/**
 * The vocabulary check prompt (design Section 9, P1). It judges definitions, not
 * just term presence: the 2026-11-27 failure was a meaning guessed from the
 * parts of a name ("ClickBench" → click-worthy headlines). Ordinary words may
 * rest on general knowledge; claims about a named thing must rest on the
 * excerpts. The phrase "vocabulary card checker" is the marker test mocks
 * dispatch on.
 */
function buildVocabularyPrompt(articles: ArticleExcerpt[], cards: { n: number; card: VocabularyItem }[]): string {
  return [
    'You are a vocabulary card checker for a bilingual news digest. Each card has a term, an English definition and a Chinese gloss.',
    'Most cards are good. Fail a card only when you can say what is wrong with it.',
    '',
    'For each card, first decide isName: true only for the proper name of one particular product, company, model, benchmark, dataset, project or person. Common nouns, verbs, phrases and technical concepts are not names, even when the story is about them.',
    '',
    'If isName is false (an ordinary word or technical concept):',
    '- Use your general knowledge. Pass the card if the definition is correct English for the sense used in this story. The excerpts do not need to define it.',
    '- For an idiom, slang or figurative expression, judge its real meaning: a definition that only restates the literal words inside it fails.',
    '',
    'If isName is true:',
    '- What the definition says the thing is or does must be stated in the excerpts. Your own background knowledge does not count, and neither does a plausible guess.',
    '- Never accept a meaning worked out from the words inside the name. Example: the excerpts only say a system "ranked first on PaperTrail", and the card defines PaperTrail as "a tool for tracking printed documents". Fail: nothing supports it.',
    '',
    'For every card:',
    '- The term must be about this story. It need not appear word for word: the excerpts may be in Chinese, or may say it in other words.',
    '- The Chinese gloss must mean the same as the term. Keeping a brand name in English is correct.',
    '- Do not fail a card for being basic, brief, or for its style.',
    '',
    'Return one entry for every card number.',
    '',
    'Excerpts:',
    formatSources(articles),
    '',
    'Cards:',
    ...cards.map(
      ({ n, card }) => `Card ${n}\n  term: ${card.term}\n  definition: ${card.definitionEn}\n  gloss: ${card.glossZh}`,
    ),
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

  /** Removes a summary and its verdicts together: neither is left without the other. */
  const deleteSummary = (storyId: number, promptVersion: string): void => {
    db.transaction((tx) => {
      tx.delete(schema.vocabularyVerdicts)
        .where(
          and(
            eq(schema.vocabularyVerdicts.storyId, storyId),
            eq(schema.vocabularyVerdicts.promptVersion, promptVersion),
          ),
        )
        .run();
      tx.delete(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .run();
    });
  };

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
      if (feedback) deleteSummary(storyId, promptVersion);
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
      deleteSummary(storyId, promptVersion);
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

    /**
     * The vocabulary half of the self-check (design Section 9, P1). Every card of
     * the story's stored summary ends with a row in `vocabulary_verdicts`:
     * 'passed', 'failed' (rules or model) or 'unchecked'. Only passed cards are
     * published. A bad card is dropped on its own and never fails the story.
     *
     * Order matters for durability: the rule verdicts and an 'unchecked' row for
     * every remaining card are written first, so if the model call keeps failing
     * the cards stay recorded, and unpublished. A retry judges only cards still
     * unchecked. A card the model leaves out stays unchecked.
     *
     * Returns the cards kept out of the edition. Records an `llm_calls` row with
     * purpose 'vocabulary-check' when the model is called.
     */
    async checkVocabulary({
      storyId,
      promptVersion = PROMPT_VERSION,
    }: {
      storyId: number;
      promptVersion?: string;
    }): Promise<{ dropped: DroppedVocabulary[] }> {
      const row = db
        .select({ vocabulary: schema.summaries.vocabulary })
        .from(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .get();
      if (!row) return { dropped: [] };

      const articles = articlesForStory(storyId);
      const sourceText = articles.map((a) => `${a.title}\n${a.excerpt}`).join('\n');
      const verdictsWhere = and(
        eq(schema.vocabularyVerdicts.storyId, storyId),
        eq(schema.vocabularyVerdicts.promptVersion, promptVersion),
      );
      const stored = () =>
        db
          .select()
          .from(schema.vocabularyVerdicts)
          .where(verdictsWhere)
          .orderBy(asc(schema.vocabularyVerdicts.position))
          .all();

      db.transaction((tx) => {
        // A verdict speaks only for the card text it judged: drop rows whose
        // card has changed or gone before seeding the current cards.
        for (const v of stored()) {
          const card = row.vocabulary[v.position];
          if (card && isSameCard(v, card)) continue;
          tx.delete(schema.vocabularyVerdicts)
            .where(and(verdictsWhere, eq(schema.vocabularyVerdicts.position, v.position)))
            .run();
        }
        row.vocabulary.forEach((card, position) => {
          const problem = vocabularyRuleProblem(card, {
            earlier: row.vocabulary.slice(0, position).map((c) => c.term),
            sourceText,
          });
          tx.insert(schema.vocabularyVerdicts)
            .values({
              storyId,
              promptVersion,
              position,
              ...card,
              status: problem ? 'failed' : 'unchecked',
              reason: problem ?? 'the check did not run',
              checker: problem ? 'rule' : null,
            })
            .onConflictDoNothing()
            .run();
        });
        // From here on the rows decide what is shown; before this commit the
        // summary stays 'pending' (or 'legacy'), never half seeded.
        tx.update(schema.summaries)
          .set({ vocabularyState: 'checked' })
          .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
          .run();
      });

      const pending = stored()
        .filter((v) => v.status === 'unchecked')
        .map((v) => ({
          n: v.position + 1,
          card: { term: v.term, definitionEn: v.definitionEn, glossZh: v.glossZh },
        }));

      if (pending.length > 0) {
        const ctx = Context.current();
        const started = Date.now();
        let ok = false;
        let usage: { inputTokens?: number; outputTokens?: number } = {};
        try {
          const result = streamText({
            model: deps.model,
            output: Output.object({ schema: VocabularyCheck }),
            prompt: buildVocabularyPrompt(articles, pending),
            temperature: 0, // a verdict should not change between two runs
            providerOptions: { ollama: { think: false } },
            abortSignal: ctx.cancellationSignal,
          });
          let partials = 0;
          for await (const _partial of result.partialOutputStream) {
            partials++;
            ctx.heartbeat({ partials });
          }
          const check = VocabularyCheck.parse(await result.output);
          ok = true;
          try {
            const u = await result.usage;
            usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens };
          } catch {
            usage = {};
          }
          db.transaction((tx) => {
            for (const { n, card } of pending) {
              // Two answers for one card that disagree resolve to the failing one.
              const answers = check.cards.filter((c) => c.n === n);
              const answer = answers.find((c) => !c.ok) ?? answers[0];
              if (!answer) continue;
              tx.update(schema.vocabularyVerdicts)
                .set({
                  status: answer.ok ? 'passed' : 'failed',
                  reason: answer.ok ? '' : answer.reason || 'rejected by the checker',
                  checker: 'model',
                  model: deps.modelName,
                  checkedAt: new Date().toISOString(),
                })
                // Only a row still waiting, and still holding the card that was judged.
                .where(
                  and(
                    verdictsWhere,
                    eq(schema.vocabularyVerdicts.position, n - 1),
                    eq(schema.vocabularyVerdicts.status, 'unchecked'),
                    eq(schema.vocabularyVerdicts.term, card.term),
                    eq(schema.vocabularyVerdicts.definitionEn, card.definitionEn),
                    eq(schema.vocabularyVerdicts.glossZh, card.glossZh),
                  ),
                )
                .run();
            }
          });
        } finally {
          db.insert(schema.llmCalls)
            .values({
              storyId,
              purpose: 'vocabulary-check',
              model: deps.modelName,
              inputTokens: usage.inputTokens ?? null,
              outputTokens: usage.outputTokens ?? null,
              ms: Date.now() - started,
              ok,
              workflowId: ctx.info.workflowExecution?.workflowId ?? null,
            })
            .run();
        }
      }

      return {
        dropped: stored().flatMap((v) =>
          v.status === 'passed' ? [] : [{ storyId, term: v.term, status: v.status, reason: v.reason }],
        ),
      };
    },
  };
}

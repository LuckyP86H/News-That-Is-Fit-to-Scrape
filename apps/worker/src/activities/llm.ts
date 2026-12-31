import { readFileSync } from 'node:fs';
import {
  type AiRelevanceVerdict,
  combinedExcerptChars,
  type DroppedVocabulary,
  isSameCard,
  MAX_VOCABULARY_CARDS,
  MIN_EFFECTIVE_EXCERPT_CHARS,
  PROMPT_VERSION,
  parseAiRelevance,
  StorySummary,
  type SummaryCheck,
  SummaryCheckAnswer,
  saysNothing,
  sourceMaterialProblems,
  summaryEntityProblems,
  summaryFormatProblems,
  summaryNumberContexts,
  summaryNumberProblems,
  VocabularyCheck,
  type VocabularyItem,
  verdictFromCheck,
  vocabularyRuleProblem,
  withNamesRestored,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { streamText } from 'ai';
import { and, asc, eq, sql } from 'drizzle-orm';
import { acquireLocalModel, generateStructured, streamFailure } from '../models.ts';
import { type ActivityDeps, chainFor } from './deps.ts';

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

const isTitleOnly = (articles: ArticleExcerpt[]): boolean => articles.every((a) => a.excerpt.trim() === '');
/**
 * Below the reserve pool's minimum body (proposal 2.1) a story is only a last resort for the
 * edition, and a line of text supports a restatement and nothing more — a qbitai tagline whose
 * page fetch failed, a one-sentence feed description. Such stories get the title-only treatment.
 */
const isThinSource = (articles: ArticleExcerpt[]): boolean =>
  combinedExcerptChars(articles.map((a) => a.excerpt)) < MIN_EFFECTIVE_EXCERPT_CHARS;

/**
 * A title supports a one-line restatement and nothing else. The prompt says so;
 * this makes sure, because a writer that adds analysis or cards anyway has only
 * its own background knowledge to draw them from.
 */
function limitToTitle(summary: StorySummary): StorySummary {
  return { ...summary, whyEn: '', whyZh: '', vocabulary: [], importance: Math.min(summary.importance, 2) };
}

const AUDIENCE_PATH = new URL('../../../../content/editorial/audience.md', import.meta.url);

export interface PreviousDraftFields {
  headlineEn: string;
  summaryEn: string;
  whyEn: string;
  headlineZh: string;
  summaryZh: string;
  whyZh: string;
}

/** The summary writer's brief (prompt v4). Exported for the offline evaluation. */
export function buildPrompt(
  articles: ArticleExcerpt[],
  audience: string,
  feedback?: string,
  previousDraft?: PreviousDraftFields,
): string {
  const titleOnly = isTitleOnly(articles);
  const parts = [
    'You are the editor of a short daily AI news digest, published in English and in Simplified Chinese.',
    'Write one story from the sources below.',
    '',
    audience.trim(),
    '',
    'Facts:',
    '- Every fact must come from the sources. No background knowledge about the event, no predictions.',
    '- Keep the certainty of the source: a plan, a claim, a question or a rumor stays one. Say who claims it when that matters.',
    '- If the sources disagree, say so in a few words.',
    '',
    'Writing:',
    '- headline: say what happened, with the subject and the specific thing. No clickbait, no colon-stacked slogans.',
    '- summary: 1 to 3 short sentences. Open with the news itself. Then give the most telling concrete detail the sources contain (a number, a mechanism, a limit, who is affected). Do not repeat the headline.',
    '- why: one sentence on the practical consequence, following from the stated facts. State the consequence itself: do not open with "Engineers", "Developers", "工程师" or "开发者", and do not tell the reader what they "can" do. Leave it empty rather than write something generic. Never "this highlights", "this underscores", "this could revolutionize" or the like.',
    '- Cut filler. No "according to the source", no mention of sources, excerpts or missing details. Name a publication only when the claim is its own reporting.',
    '- The Chinese is written natively, the way a good Chinese tech editor would write it, not translated from your English.',
    '- In the English, a company, product or organization the sources name only in Chinese keeps that name: use an English name only if the sources give one, otherwise write it in pinyin with the Chinese once, as in Lanshan Robotics (蓝山机器人). Never make up an English brand name.',
    "- Names in the Chinese keep their original spelling: models, products, projects, benchmarks and people (Claude, never 克劳德; Gemini, never 杰米尼). Use a Chinese company name only when it is the company's own or the everyday one (腾讯, 英伟达, 谷歌).",
    '- A technical term with no standard Chinese equivalent stays in English. If this reader needs help with it, add the Chinese meaning in parentheses after it, once: speculative decoding（推测解码）.',
    '- vocabulary: 0 to 3 terms this reader may NOT know and needs for this story. Define the term as used here, in at most 20 words. If a name is not explained by the sources, do not make a card for it. Zero cards is a good answer.',
    '- importance: 5 only for news most of the industry will talk about; most stories are 2 or 3.',
  ];
  if (titleOnly) {
    parts.push(
      '',
      'These sources are titles only. Write the summary as one plain sentence stating what the title says, in both languages, adding nothing about who made it, whether it is open source, or what happened beyond the title. Leave both why fields empty, give no vocabulary cards, and set importance to at most 2.',
    );
  } else if (isThinSource(articles)) {
    parts.push(
      '',
      'These sources give only a title and a line of text. Write the summary as one plain sentence stating what the title and that line say, in both languages, adding nothing about who made it, whether it is open source, or what happened beyond them. Leave both why fields empty, give no vocabulary cards, and set importance to at most 2.',
    );
  }
  parts.push('', formatSources(articles));
  if (feedback) {
    if (previousDraft) {
      parts.push(
        '',
        'Previous draft:',
        `Headline (EN): ${previousDraft.headlineEn}`,
        `Summary (EN): ${previousDraft.summaryEn}`,
        `Why (EN): ${previousDraft.whyEn || '(none)'}`,
        `Headline (ZH): ${previousDraft.headlineZh}`,
        `Summary (ZH): ${previousDraft.summaryZh}`,
        `Why (ZH): ${previousDraft.whyZh || '(none)'}`,
      );
    }
    // Deletion-first (proposal 2.4.1): on 2026-12-14 the writer copied a checker's
    // invented attribution (story-306) and an invented year (story-311) into its
    // rewrite, and the next check killed the story for them.
    parts.push(
      '',
      'A fact-check of your previous version flagged the claims below. Fix each one by editing only the flagged words: delete the claim, or replace it with wording the sources above state, and apply the same fix to the other language if it repeats that claim. Keep every other sentence and field unchanged.',
      'The notes after each claim say what may be wrong. They are not a source and may themselves be wrong: never copy a date, number, name, attribution or cause from them unless the sources above state it, and do not add negative claims or speculation from the checker notes. When in doubt, delete the detail.',
      feedback,
    );
  }
  return parts.join('\n');
}

/**
 * The self-check prompt. Strict about facts, tolerant of wording: the first
 * version rejected 14 of 20 stories on 2026-11-28, many for paraphrase. The
 * word "fact-checker" in the first line is also the marker test mocks dispatch on.
 * The date rule exists because the local model rejected source-stated dates as
 * "in the future" (stories 57 on 2026-11-29 and 68 on 2026-11-30). The title,
 * own-knowledge and quote rules exist because on 2026-11-30 it rejected a
 * title-stated figure, doubted a source-named model as "likely a hallucination",
 * and listed its own working notes as problems (stories 60 and 64).
 */
export function buildCheckPrompt(
  articles: ArticleExcerpt[],
  summary: {
    headlineEn: string;
    summaryEn: string;
    whyEn: string;
    headlineZh: string;
    summaryZh: string;
    whyZh: string;
  },
): string {
  const numberContexts = summaryNumberContexts(summary, articles);
  return [
    'You are a careful fact-checker verifying a news summary against its sources. The sources may be in English or Chinese.',
    '',
    'Report a problem only for a real factual error:',
    '- a number, date, name, quote, product, place or event that the sources do not state, or that contradicts them;',
    '- who did what, or to whom, is changed;',
    '- more certainty than the source: a plan, claim, question or rumor reported as an established fact;',
    '- a cause or result the sources do not state, presented as fact;',
    '- the English and Chinese versions saying different things.',
    '',
    'These are NOT problems: paraphrase, translation, condensing, an obvious equivalent ("halt" for "pause"), a close translation of a name or term ("Embodied AI" for 具身智能), leaving details out (omitting a count, a name, or some items of a list), or wording and style.',
    "Each source's title is part of that source: a fact stated only in a title is stated by the sources.",
    'Judge only against the sources, never against your own knowledge: a product, model, version or event the sources name exists for this check, however unfamiliar it is to you.',
    "Judge dates only against the sources. Do not compare them with today's date or with what you believe has happened yet: a date that seems to be in the future is correct if the sources state it. The tense and certainty around a date must still match the sources: a plan to ship on a date is not a release on it.",
    'The "why" lines are editorial analysis. Accept reasonable, modest implications of the stated facts; report them only if they introduce a new fact or an unsupported strong claim.',
    '',
    'Answer with a problems list. List only real errors; do not list claims you checked and found supported, and do not think aloud in the list. For each error give:',
    '- claim: the wrong words copied exactly from the summary (a problem that does not quote the summary is ignored);',
    '- sourceSays: the words of the sources that show the error, copied exactly in their own language (never a paraphrase or a translation), or "not stated in the sources";',
    '- mismatch: in a few words, how the claim differs from what the sources say. If you find no difference, write "none": the claim is supported, so leave it out or mark it false;',
    '- kind: not-stated, contradicts, overstated (more certainty than the source), wrong-actor, or languages-differ;',
    '- isError: true only when mismatch names a real difference.',
    'A source saying the same thing in other words or in the other language is not a difference.',
    'If the summary is faithful, answer with an empty problems list.',
    '',
    'Sources:',
    formatSources(articles),
    '',
    'Summary to verify:',
    `Headline (EN): ${summary.headlineEn}`,
    `Summary (EN): ${summary.summaryEn}`,
    `Why (EN): ${summary.whyEn || '(none)'}`,
    `Headline (ZH): ${summary.headlineZh}`,
    `Summary (ZH): ${summary.summaryZh}`,
    `Why (ZH): ${summary.whyZh || '(none)'}`,
    ...(numberContexts.length > 0
      ? [
          '',
          'Numbers to verify — compare each summary snippet against the source snippets below. Add an entry to `problems` (quoting the exact summary words) ONLY when a number contradicts the sources, adds a strict bound the sources lack, drops a required bound or approximation, or reverses a bound direction. Equivalent wording across languages or softening an exact figure with an approximation is NOT a problem:',
          ...numberContexts,
        ]
      : []),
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
     * summary is deleted first and regenerated with the checker's problems appended to the prompt,
     * for the re-summarize attempts the storyWorkflow child allows before giving up on the story.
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
      let previousDraft: PreviousDraftFields | undefined;
      if (feedback) {
        previousDraft = db
          .select({
            headlineEn: schema.summaries.headlineEn,
            summaryEn: schema.summaries.summaryEn,
            whyEn: schema.summaries.whyEn,
            headlineZh: schema.summaries.headlineZh,
            summaryZh: schema.summaries.summaryZh,
            whyZh: schema.summaries.whyZh,
          })
          .from(schema.summaries)
          .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
          .get();
        deleteSummary(storyId, promptVersion);
      }
      const done = db
        .select({ storyId: schema.summaries.storyId })
        .from(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .get();
      if (done) return { storyId, skipped: true };

      const articles = articlesForStory(storyId);
      const audience = readFileSync(AUDIENCE_PATH, 'utf8');
      const draft = async (notes?: string, purpose = 'summarize', prior?: PreviousDraftFields) => {
        const { object, modelName } = await generateStructured({
          db,
          chain: chainFor(deps, 'writer'),
          schema: StorySummary,
          prompt: buildPrompt(articles, audience, notes, prior),
          purpose,
          storyId,
        });
        const limited = isThinSource(articles) ? limitToTitle(object) : object;
        return {
          summary: withNamesRestored({ ...limited, vocabulary: limited.vocabulary.slice(0, MAX_VOCABULARY_CARDS) }),
          modelName,
        };
      };
      let { summary, modelName } = await draft(
        feedback,
        'summarize',
        previousDraft && !saysNothing(previousDraft) ? previousDraft : undefined,
      );
      // Repair deterministic format, source-material, number, and entity faults
      // inside summarizeStory so they do not consume storyWorkflow's rewrites
      // before the model check runs. Each repair draft is re-checked; at most
      // two attempts, breaking early when every fault was already in incoming
      // `feedback` or the previous repair made no progress.
      let previousProblems: string[] | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const deterministicProblems = [
          ...summaryFormatProblems(summary),
          ...sourceMaterialProblems(summary),
          ...summaryNumberProblems(summary, articles),
          ...summaryEntityProblems(summary, articles),
        ];
        if (deterministicProblems.length === 0) break;
        if (feedback && deterministicProblems.every((p) => feedback.includes(p))) break;
        if (
          previousProblems &&
          deterministicProblems.length === previousProblems.length &&
          deterministicProblems.every((p, i) => p === previousProblems?.[i])
        ) {
          break;
        }
        previousProblems = deterministicProblems;
        const remainingFeedback = feedback
          ? feedback
              .split('\n')
              .filter((line) => !deterministicProblems.some((p) => line.includes(p)))
              .join('\n')
              .replace(/\n*Rejected in an earlier draft too; do not bring any of these back:\s*$/, '')
              .trim()
          : '';
        const repairFeedback = [
          ...deterministicProblems.map((p) => `- ${p}`),
          ...(remainingFeedback ? ['', 'Keep these fixes from the earlier check too:', remainingFeedback] : []),
        ].join('\n');
        ({ summary, modelName } = await draft(
          repairFeedback,
          'summarize-repair',
          saysNothing(summary) ? undefined : summary,
        ));
      }
      db.insert(schema.summaries)
        .values({ storyId, promptVersion, model: modelName, ...summary })
        .onConflictDoNothing()
        .run();
      return { storyId, skipped: false };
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
      let ok = false;
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      // The local model can take longer than the heartbeat timeout to load, and
      // sends nothing until it has. Without this the call is cancelled mid-load,
      // the next one starts the load again, and the edition stalls (seen on
      // 2026-11-29: 29 calls in a row, 17 minutes).
      let partials = 0;
      const beat = setInterval(() => ctx.heartbeat({ partials }), 5_000);
      // The relevance check always runs on the local model, so it waits its turn
      // with every other local call (heartbeating meanwhile).
      let release: () => void;
      try {
        release = await acquireLocalModel(ctx.cancellationSignal);
      } catch (err) {
        clearInterval(beat);
        throw err;
      }
      const started = Date.now();
      let streamed: unknown;
      try {
        const result = streamText({
          model: deps.model,
          prompt: buildRelevancePrompt(article.title, article.excerpt),
          providerOptions: { ollama: { think: false } },
          abortSignal: ctx.cancellationSignal,
          // Temporal's activity retries are the retries (as in generateStructured):
          // the SDK's own two more tries per attempt made 30 checks against a
          // stopped Ollama take nine minutes on 2026-12-20.
          maxRetries: 0,
          onError: ({ error }) => {
            streamed = error;
          },
        });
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
      } catch (err) {
        // Cancellation stays a cancellation (as in generateStructured): the
        // streamed abort error must not replace it with a plain failure.
        if (ctx.cancellationSignal.aborted) throw err;
        throw streamFailure(err, streamed);
      } finally {
        clearInterval(beat);
        release();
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
     * exhausts its rewrite attempts: the story is skipped, and a skipped story must have no summary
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
     * summary itself — the child workflow decides what a failed check means (up to two re-summarize
     * attempts with cumulative feedback before skipping the story). Records an `llm_calls` row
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
          whyEn: schema.summaries.whyEn,
          headlineZh: schema.summaries.headlineZh,
          summaryZh: schema.summaries.summaryZh,
          whyZh: schema.summaries.whyZh,
        })
        .from(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .get();
      if (!summary) return { ok: false, problems: [`no summary stored for story ${storyId}`] };
      // LEARNING.md proposal 1: a summary that describes its own source
      // material ("the excerpt contains no text") fails without a model
      // call — the model check cannot catch it, since such a summary is
      // faithful to an empty excerpt. No llm_calls row: nothing was called.
      const articles = articlesForStory(storyId);
      // Run both the free number check and the model check together so any
      // workflow rewrite receives every finding at once instead of spending a
      // rewrite before the model checker has seen the summary.
      const formatProblems = summaryFormatProblems(summary);
      const deterministicContentProblems = [
        ...summaryNumberProblems(summary, articles),
        ...summaryEntityProblems(summary, articles),
      ];
      const metaProblems = sourceMaterialProblems(summary);
      if (formatProblems.length > 0 || metaProblems.length > 0) {
        return { ok: false, problems: [...formatProblems, ...metaProblems, ...deterministicContentProblems] };
      }

      const allSourceText = articles.flatMap((a) => [a.title, a.excerpt]).join('\n');
      let verdict: ReturnType<typeof verdictFromCheck>;
      try {
        const { object } = await generateStructured({
          db,
          chain: chainFor(deps, 'checker'),
          schema: SummaryCheckAnswer,
          prompt: buildCheckPrompt(articles, summary),
          purpose: 'check',
          storyId,
          temperature: 0,
        });
        verdict = verdictFromCheck(object, Object.values(summary).join('\n'), allSourceText);
      } catch (error) {
        // A checker outage must not turn a free deterministic fail into
        // activity retries; with no deterministic faults there is nothing to
        // return, so the failure still propagates. Cancellation always propagates.
        if (Context.current().cancellationSignal.aborted || deterministicContentProblems.length === 0) throw error;
        return { ok: false, problems: deterministicContentProblems };
      }
      if (deterministicContentProblems.length === 0) return verdict;
      // Drop model findings that quote a figure or token a deterministic problem already covers.
      const quotedTokens = deterministicContentProblems.flatMap((p) =>
        [...p.matchAll(/"([^"]+)"/g)].map((m) => m[1] as string),
      );
      const modelProblems = verdict.problems.filter((p) => !quotedTokens.some((q) => q && p.includes(q)));
      const problems = [...deterministicContentProblems, ...modelProblems];
      return { ...verdict, ok: false, problems };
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
        const { object: check, modelName } = await generateStructured({
          db,
          chain: chainFor(deps, 'vocabulary'),
          schema: VocabularyCheck,
          prompt: buildVocabularyPrompt(articles, pending),
          purpose: 'vocabulary-check',
          storyId,
          temperature: 0, // a verdict should not change between two runs
        });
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
                model: modelName,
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
      }

      return {
        dropped: stored().flatMap((v) =>
          v.status === 'passed' ? [] : [{ storyId, term: v.term, status: v.status, reason: v.reason }],
        ),
      };
    },
  };
}

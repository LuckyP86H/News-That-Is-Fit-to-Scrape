import { PROMPT_VERSION, StorySummary } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { Output, streamText } from 'ai';
import { and, eq } from 'drizzle-orm';
import type { ActivityDeps } from './deps.ts';

export interface SummarizeResult {
  storyId: number;
  skipped: boolean;
}

function buildPrompt(articles: { title: string; excerpt: string; source: string }[]): string {
  const sources = articles
    .map((a, i) => `Source ${i + 1} (${a.source})\nTitle: ${a.title}\nExcerpt: ${a.excerpt || '(none)'}`)
    .join('\n\n');
  return [
    'You write a daily AI news digest in English and Simplified Chinese.',
    'Summarize the story below. Use only facts stated in the sources; do not add opinions, predictions or background knowledge.',
    'If the sources disagree, say so briefly.',
    'Also list 3-5 vocabulary items: key English terms that appear in the sources, each with a short English definition and a Chinese gloss. Do not translate brand or product names in the Chinese text; keep them in English.',
    '',
    sources,
  ].join('\n');
}

export function llmActivities(deps: ActivityDeps) {
  const { db } = deps;

  return {
    /**
     * Writes the bilingual summary of one story. Idempotent per (story, prompt version): a retry after a crash,
     * or a second run, skips stories that already have a summary. Heartbeats while the model streams.
     */
    async summarizeStory({
      storyId,
      promptVersion = PROMPT_VERSION,
    }: {
      storyId: number;
      promptVersion?: string;
    }): Promise<SummarizeResult> {
      const done = db
        .select({ storyId: schema.summaries.storyId })
        .from(schema.summaries)
        .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, promptVersion)))
        .get();
      if (done) return { storyId, skipped: true };

      const articles = db
        .select({ title: schema.articles.title, excerpt: schema.articles.excerpt, source: schema.sources.name })
        .from(schema.storyArticles)
        .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
        .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
        .where(eq(schema.storyArticles.storyId, storyId))
        .all()
        .slice(0, 6); // keep the prompt well inside the model's context

      const ctx = Context.current();
      const started = Date.now();
      let ok = false;
      let usage: { inputTokens?: number; outputTokens?: number } = {};
      try {
        const result = streamText({
          model: deps.model,
          output: Output.object({ schema: StorySummary }),
          prompt: buildPrompt(articles),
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
  };
}

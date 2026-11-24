import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROMPT_VERSION, type RenderedStory, renderEditionMarkdown } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { and, asc, eq } from 'drizzle-orm';
import { generateRssFeed } from 'feedsmith';
import type { ActivityDeps } from './deps.ts';

export interface RenderResult {
  editionDate: string;
  storyCount: number;
  markdownPath: string;
  alreadyPublished: boolean;
}

export function editionActivities(deps: ActivityDeps) {
  const { db } = deps;
  const editionsDir = join(deps.dataDir, 'editions');
  const publishedDir = join(deps.dataDir, 'published');

  function loadStories(editionDate: string): RenderedStory[] {
    const rows = db
      .select({
        storyId: schema.stories.id,
        headlineEn: schema.summaries.headlineEn,
        summaryEn: schema.summaries.summaryEn,
        headlineZh: schema.summaries.headlineZh,
        summaryZh: schema.summaries.summaryZh,
        vocabulary: schema.summaries.vocabulary,
      })
      .from(schema.stories)
      .innerJoin(
        schema.summaries,
        and(eq(schema.summaries.storyId, schema.stories.id), eq(schema.summaries.promptVersion, PROMPT_VERSION)),
      )
      .where(eq(schema.stories.editionDate, editionDate))
      .orderBy(asc(schema.stories.id))
      .all();
    return rows.map(({ storyId, ...summary }) => ({
      ...summary,
      sources: db
        .select({ name: schema.sources.name, url: schema.articles.canonicalUrl })
        .from(schema.storyArticles)
        .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
        .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
        .where(eq(schema.storyArticles.storyId, storyId))
        .all(),
    }));
  }

  return {
    /** Today's date in the edition time zone. Step 6 replaces this with the schedule's scheduled time. */
    async resolveEditionDate(): Promise<string> {
      return new Intl.DateTimeFormat('en-CA', { timeZone: deps.editionTimeZone }).format(deps.now());
    },

    /** Writes the draft edition (Markdown, JSON, RSS) under <dataDir>/editions. Stories without a summary are left out. */
    async renderEdition({
      editionDate,
      missingSources = [],
    }: {
      editionDate: string;
      missingSources?: string[];
    }): Promise<RenderResult> {
      const markdownPath = join(editionsDir, `${editionDate}.md`);
      const current = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
      if (current?.status === 'published') {
        return { editionDate, storyCount: current.storyCount, markdownPath, alreadyPublished: true };
      }

      const stories = loadStories(editionDate);
      mkdirSync(editionsDir, { recursive: true });
      writeFileSync(markdownPath, renderEditionMarkdown({ date: editionDate, stories, missingSources }));
      writeFileSync(
        join(editionsDir, `${editionDate}.json`),
        JSON.stringify({ date: editionDate, missingSources, stories }, null, 2),
      );
      writeFileSync(
        join(editionsDir, `${editionDate}.xml`),
        generateRssFeed({
          title: `AI News · AI 新闻 — ${editionDate}`,
          link: 'https://github.com/LuckyP86H/News-That-Is-Fit-to-Scrape',
          description: 'A daily AI news digest in English and Chinese.',
          items: stories.map((s) => ({
            title: s.headlineEn,
            link: s.sources[0]?.url,
            description: `${s.summaryEn}\n\n${s.headlineZh}\n${s.summaryZh}`,
          })),
        }),
      );

      const values = {
        date: editionDate,
        status: 'draft' as const,
        missingSources,
        storyCount: stories.length,
        updatedAt: deps.now().toISOString(),
      };
      db.insert(schema.editions).values(values).onConflictDoUpdate({ target: schema.editions.date, set: values }).run();
      return { editionDate, storyCount: stories.length, markdownPath, alreadyPublished: false };
    },

    /** Publishes a rendered edition at most once per date: a second call changes nothing. */
    async publishEdition({ editionDate }: { editionDate: string }): Promise<{ alreadyPublished: boolean }> {
      const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
      if (!edition) {
        throw ApplicationFailure.nonRetryable(`Edition ${editionDate} has not been rendered`, 'EditionNotRendered');
      }
      if (edition.status === 'published') return { alreadyPublished: true };

      // File first, then status: if the worker dies in between, a retry simply copies the file again.
      mkdirSync(publishedDir, { recursive: true });
      try {
        copyFileSync(join(editionsDir, `${editionDate}.md`), join(publishedDir, `${editionDate}.md`));
      } catch (err) {
        // A missing draft file can never appear on a retry: fail the same non-retryable way as a missing row.
        if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
          throw ApplicationFailure.nonRetryable(`Edition ${editionDate} has not been rendered`, 'EditionNotRendered');
        }
        throw err;
      }
      db.update(schema.editions)
        .set({ status: 'published', publishedAt: deps.now().toISOString(), updatedAt: deps.now().toISOString() })
        .where(eq(schema.editions.date, editionDate))
        .run();
      return { alreadyPublished: false };
    },
  };
}

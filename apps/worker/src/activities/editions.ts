import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderEditionMarkdown, resolveEditionDate as resolveEditionDatePure } from '@newsroom/core';
import { getEditionStories, schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { eq } from 'drizzle-orm';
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

  // The story read is shared with the console: getEditionStories in @newsroom/core/db.
  const loadStories = (editionDate: string) => getEditionStories(db, editionDate);

  return {
    /**
     * The edition's date (Step 6). The workflow passes the schedule's
     * `TemporalScheduledStartTime` when this run came from a schedule, and the
     * date is that slot's calendar date in the edition time zone — so catch-up
     * and backfill runs edition their slot, not today. With no scheduled time
     * it is today in the edition time zone. The precedence rules live in
     * `resolveEditionDate` in @newsroom/core, unit-tested there.
     */
    async resolveEditionDate(input?: { scheduledStartTime?: string }): Promise<string> {
      return resolveEditionDatePure({
        scheduledStartTime: input?.scheduledStartTime,
        now: deps.now(),
        timeZone: deps.editionTimeZone,
      });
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

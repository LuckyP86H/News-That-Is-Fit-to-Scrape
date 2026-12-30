import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BRAND,
  parseEditionDate,
  renderEditionMarkdown,
  renderEditionMarkdownV2,
  resolveEditionDate as resolveEditionDatePure,
} from '@newsroom/core';
import { getEditionStories, schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { generateRssFeed } from 'feedsmith';
import { checkMacWakeSustainable, type WakeCheckResult } from '../power.ts';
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

  /**
   * The layout an edition's existing Markdown was rendered with, so a
   * re-render (story:backfill) adds the story without converting an old v1
   * edition to v2. No layout is stored, so this reads the file: v2 is the
   * contents block under the title. A missing file, or an edition with no
   * stories (v2 renders no contents block for one), defaults to v2, the
   * layout current runs use.
   */
  const existingLayout = (markdownPath: string, storyCount: number): 'v1' | 'v2' => {
    if (storyCount === 0 || !existsSync(markdownPath)) return 'v2';
    return readFileSync(markdownPath, 'utf8').includes('\n## Contents · 目录\n') ? 'v2' : 'v1';
  };

  /** Writes the draft Markdown, JSON and RSS under <dataDir>/editions from the stories with a summary. */
  const writeDraftFiles = (editionDate: string, missingSources: string[], layout: 'v1' | 'v2') => {
    const stories = loadStories(editionDate);
    mkdirSync(editionsDir, { recursive: true });
    const render = layout === 'v2' ? renderEditionMarkdownV2 : renderEditionMarkdown;
    writeFileSync(join(editionsDir, `${editionDate}.md`), render({ date: editionDate, stories, missingSources }));
    writeFileSync(
      join(editionsDir, `${editionDate}.json`),
      JSON.stringify({ date: editionDate, missingSources, stories }, null, 2),
    );
    writeFileSync(
      join(editionsDir, `${editionDate}.xml`),
      generateRssFeed({
        title: `${BRAND} — ${editionDate}`,
        link: 'https://github.com/LuckyP86H/News-That-Is-Fit-to-Scrape',
        description: 'A daily AI news digest in English and Chinese.',
        items: stories.map((s) => ({
          title: s.headlineEn,
          link: s.sources[0]?.url,
          description: `${s.summaryEn}\n\n${s.headlineZh}\n${s.summaryZh}`,
        })),
      }),
    );
    return stories;
  };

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

    /**
     * Writes the draft edition (Markdown, JSON, RSS) under <dataDir>/editions. Stories without a summary are left out.
     * `layout` is the Step 8 render patch's flag: 'v2' adds the contents block; absent or 'v1' is the
     * original layout, so callers from before the patch (and replays of their histories) render as before.
     * 'preserve' (story:backfill re-rendering a draft) keeps the layout the draft already has.
     */
    async renderEdition({
      editionDate,
      missingSources = [],
      layout = 'v1',
    }: {
      editionDate: string;
      missingSources?: string[];
      layout?: 'v1' | 'v2' | 'preserve';
    }): Promise<RenderResult> {
      const markdownPath = join(editionsDir, `${editionDate}.md`);
      const current = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
      if (current?.status === 'published') {
        return { editionDate, storyCount: current.storyCount, markdownPath, alreadyPublished: true };
      }

      const stories = writeDraftFiles(
        editionDate,
        missingSources,
        layout === 'preserve' ? existingLayout(markdownPath, current?.storyCount ?? 0) : layout,
      );

      // A re-render must not resurrect a rejected edition: if this date was
      // already rejected, the rejection (status and reason) survives the new
      // run's render; the run's own approval wait decides what happens next,
      // and a fresh rejection or a publish supersedes it from there.
      const wasRejected = current?.status === 'rejected';
      const values = {
        date: editionDate,
        status: wasRejected ? ('rejected' as const) : ('draft' as const),
        missingSources,
        storyCount: stories.length,
        rejectionReason: wasRejected ? (current?.rejectionReason ?? null) : null,
        updatedAt: deps.now().toISOString(),
      };
      db.insert(schema.editions).values(values).onConflictDoUpdate({ target: schema.editions.date, set: values }).run();
      return { editionDate, storyCount: stories.length, markdownPath, alreadyPublished: false };
    },

    /**
     * Re-renders an edition that is already published, from the database, and
     * refreshes its published copy and story count; `publishedAt` is kept.
     * For `story:backfill`, after a dropped story's summary passes post-publish
     * (2026-12-29 story-520). `renderEdition` never re-renders a published
     * edition, so a story added later otherwise reaches neither file nor count.
     * Refuses, changing nothing, unless the row is exactly 'published'.
     */
    async refreshPublishedEdition({ editionDate }: { editionDate: string }): Promise<{ storyCount: number }> {
      const current = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
      if (current?.status !== 'published') {
        throw ApplicationFailure.nonRetryable(
          `Edition ${editionDate} is not published (status: ${current ? current.status : 'no edition row'}); refusing to refresh it`,
          'EditionNotPublished',
        );
      }
      const stories = writeDraftFiles(
        editionDate,
        current.missingSources,
        existingLayout(join(publishedDir, `${editionDate}.md`), current.storyCount),
      );
      mkdirSync(publishedDir, { recursive: true });
      copyFileSync(join(editionsDir, `${editionDate}.md`), join(publishedDir, `${editionDate}.md`));
      db.update(schema.editions)
        .set({ storyCount: stories.length, updatedAt: deps.now().toISOString() })
        .where(eq(schema.editions.date, editionDate))
        .run();
      return { storyCount: stories.length };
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
        .set({
          status: 'published',
          publishedAt: deps.now().toISOString(),
          // A published edition carries no rejection reason, even if an
          // earlier run of the same date was rejected before this one.
          rejectionReason: null,
          updatedAt: deps.now().toISOString(),
        })
        .where(eq(schema.editions.date, editionDate))
        .run();
      return { alreadyPublished: false };
    },

    /**
     * Records a rejection (Step 5 fix round, PR #16 review): the editions row
     * flips to 'rejected' with the reject update's reason, so a rejected
     * edition no longer sits in the database as a 'draft' forever with its
     * reason trapped in the workflow result. Idempotent per decision: a retry
     * with the same reason changes nothing, a later rejection with a new
     * reason supersedes the old one, and a published edition can never be
     * flipped to rejected.
     */
    async markEditionRejected({
      editionDate,
      reason,
    }: {
      editionDate: string;
      reason: string;
    }): Promise<{ alreadyRejected: boolean }> {
      const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
      if (!edition) {
        throw ApplicationFailure.nonRetryable(`Edition ${editionDate} has not been rendered`, 'EditionNotRendered');
      }
      if (edition.status === 'published') {
        throw ApplicationFailure.nonRetryable(
          `Edition ${editionDate} is already published and cannot be rejected`,
          'EditionAlreadyPublished',
        );
      }
      if (edition.status === 'rejected' && edition.rejectionReason === reason) {
        return { alreadyRejected: true };
      }
      db.update(schema.editions)
        .set({ status: 'rejected', rejectionReason: reason, updatedAt: deps.now().toISOString() })
        .where(eq(schema.editions.date, editionDate))
        .run();
      return { alreadyRejected: false };
    },

    /**
     * Checks whether the Mac is in a sustainable wake state (`AppleClamshellCausesSleep == No`)
     * rather than a short closed-lid DarkWake maintenance burst.
     */
    async checkSustainableWake(): Promise<WakeCheckResult> {
      return deps.checkWake ? await deps.checkWake() : await checkMacWakeSustainable();
    },

    /**
     * Atomically rolls back an unpublished edition that failed its minimum-story
     * circuit breaker (or was cancelled before publishing): frees all `story_articles`
     * rows so the next retry/wake can re-cluster and summarize those articles, while
     * preserving `llm_calls` spend attribution under `edition-<date>-...`.
     * Never modifies an already-published or rejected edition.
     */
    async rollbackEdition({
      editionDate,
    }: {
      editionDate: string;
    }): Promise<{ rolledBack: boolean; freedStories: number }> {
      // The date names files this deletes: refuse anything but YYYY-MM-DD, as exportEdition does.
      try {
        parseEditionDate(editionDate);
      } catch {
        throw ApplicationFailure.nonRetryable(
          `Edition date ${editionDate} is not a YYYY-MM-DD date; refusing to roll back`,
          'InvalidEditionDate',
        );
      }
      const outcome = db.transaction((tx) => {
        const current = tx.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
        if (current?.status === 'published' || current?.status === 'rejected') {
          return { rolledBack: false, freedStories: 0 };
        }
        const storyIds = tx
          .select({ id: schema.stories.id })
          .from(schema.stories)
          .where(eq(schema.stories.editionDate, editionDate))
          .all()
          .map((r) => r.id);

        if (storyIds.length > 0) {
          tx.update(schema.llmCalls)
            .set({
              storyId: null,
              workflowId: sql`case when ${schema.llmCalls.workflowId} like ${`edition-${editionDate}-%`} then ${schema.llmCalls.workflowId} else ${`edition-${editionDate}-`} || coalesce(${schema.llmCalls.workflowId}, 'story') end`,
            })
            .where(inArray(schema.llmCalls.storyId, storyIds))
            .run();
          tx.delete(schema.vocabularyVerdicts).where(inArray(schema.vocabularyVerdicts.storyId, storyIds)).run();
          tx.delete(schema.summaries).where(inArray(schema.summaries.storyId, storyIds)).run();
          tx.delete(schema.storyArticles).where(inArray(schema.storyArticles.storyId, storyIds)).run();
          tx.delete(schema.stories).where(inArray(schema.stories.id, storyIds)).run();
        }
        tx.delete(schema.editions)
          .where(and(eq(schema.editions.date, editionDate), eq(schema.editions.status, 'draft')))
          .run();
        return { rolledBack: true, freedStories: storyIds.length };
      });

      if (outcome.rolledBack) {
        for (const ext of ['md', 'json', 'xml']) {
          rmSync(join(editionsDir, `${editionDate}.${ext}`), { force: true });
        }
      }
      return outcome;
    },
  };
}

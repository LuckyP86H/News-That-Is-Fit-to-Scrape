import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DeskMatch } from '@newsroom/core';
import { jaccard, PROMPT_VERSION, titleTokens } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { asc, eq } from 'drizzle-orm';
import type { ActivityDeps } from './deps.ts';
import { USER_AGENT } from './deps.ts';

/**
 * Step 10 research activities: the news desk's edition scan, and the deep-dive
 * agent's tools. All are plain activities — the desk workflow and the agent
 * workflow call them through proxies, and the agent's tools wrap them.
 */
export function researchActivities(deps: ActivityDeps) {
  const { db } = deps;

  return {
    /**
     * News desk: scans the stories of *published* editions for watched topics
     * (case-insensitive substring over the story headline and both summaries)
     * and returns the new matches. Read-only: the workflow owns the record —
     * matches live in its queryable state and survive continue-as-new with
     * it — and `excludeStoryIds` (the stories already recorded) keeps a
     * rescan from reporting the same story twice.
     */
    async scanWatchedTopics({
      topics,
      excludeStoryIds = [],
    }: {
      topics: string[];
      excludeStoryIds?: number[];
    }): Promise<DeskMatch[]> {
      const wanted = topics.map((t) => t.trim().toLowerCase()).filter((t) => t !== '');
      if (wanted.length === 0) return [];
      const excluded = new Set(excludeStoryIds);
      const publishedDates = db
        .select({ date: schema.editions.date })
        .from(schema.editions)
        .where(eq(schema.editions.status, 'published'))
        .all()
        .map((r) => r.date);
      const matches: DeskMatch[] = [];
      for (const date of publishedDates) {
        const storyRows = db
          .select({ id: schema.stories.id, headline: schema.stories.headline })
          .from(schema.stories)
          .where(eq(schema.stories.editionDate, date))
          .orderBy(asc(schema.stories.id))
          .all();
        for (const row of storyRows) {
          if (excluded.has(row.id)) continue;
          const summary = db.select().from(schema.summaries).where(eq(schema.summaries.storyId, row.id)).get();
          const text = [
            row.headline,
            summary?.headlineEn ?? '',
            summary?.summaryEn ?? '',
            summary?.headlineZh ?? '',
            summary?.summaryZh ?? '',
          ]
            .join('\n')
            .toLowerCase();
          for (const topic of wanted) {
            if (text.includes(topic)) {
              matches.push({ topic, storyId: row.id, headline: row.headline, editionDate: date });
            }
          }
        }
      }
      return matches;
    },

    /** Deep dive: the story's stored material — headline, summaries and source links. */
    async getStoryForDeepDive({ storyId }: { storyId: number }): Promise<{
      storyId: number;
      headline: string;
      summaryEn: string;
      summaryZh: string;
      sources: { name: string; url: string }[];
    }> {
      const story = db.select().from(schema.stories).where(eq(schema.stories.id, storyId)).get();
      if (!story) throw ApplicationFailure.nonRetryable(`Unknown story ${storyId}`, 'StoryNotFound');
      const summary = db
        .select()
        .from(schema.summaries)
        .where(eq(schema.summaries.storyId, storyId))
        .all()
        .find((s) => s.promptVersion === PROMPT_VERSION);
      const sources = db
        .select({ name: schema.sources.name, url: schema.articles.canonicalUrl })
        .from(schema.storyArticles)
        .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
        .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
        .where(eq(schema.storyArticles.storyId, storyId))
        .all();
      return {
        storyId,
        headline: story.headline,
        summaryEn: summary?.summaryEn ?? '',
        summaryZh: summary?.summaryZh ?? '',
        sources,
      };
    },

    /**
     * Deep-dive tool: fetches one article page and returns its readable text
     * (tags stripped, capped). Network/HTTP failures throw ordinary errors
     * where a retry could help; a 404 is gone for good.
     */
    async fetchArticlePage({ url }: { url: string }): Promise<{ url: string; text: string }> {
      const res = await deps.fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html, text/plain;q=0.9, */*;q=0.5' },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 404 || res.status === 410) {
        throw ApplicationFailure.nonRetryable(`${url} returned HTTP ${res.status}`, 'ArticleNotFound');
      }
      if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
      const html = await res.text();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .replace(/\s+([.,!?;:])/g, '$1')
        .trim();
      return { url, text: text.slice(0, 4000) };
    },

    /**
     * Deep-dive tool: finds stories related to one story — other stories whose
     * headlines share title tokens with it (the same Jaccard the clusterer
     * uses, at a looser 0.25), newest editions first, capped at 5.
     */
    async findRelatedStories({
      storyId,
      limit = 5,
    }: {
      storyId: number;
      limit?: number;
    }): Promise<{ storyId: number; headline: string; editionDate: string }[]> {
      const story = db.select().from(schema.stories).where(eq(schema.stories.id, storyId)).get();
      if (!story) throw ApplicationFailure.nonRetryable(`Unknown story ${storyId}`, 'StoryNotFound');
      const mine = titleTokens(story.headline);
      const others = db
        .select()
        .from(schema.stories)
        .all()
        .filter((s) => s.id !== storyId);
      return others
        .map((s) => ({
          storyId: s.id,
          headline: s.headline,
          editionDate: s.editionDate,
          score: jaccard(mine, titleTokens(s.headline)),
        }))
        .filter((s) => s.score >= 0.25)
        .sort((a, b) => b.score - a.score || b.editionDate.localeCompare(a.editionDate))
        .slice(0, limit)
        .map(({ storyId: id, headline, editionDate }) => ({ storyId: id, headline, editionDate }));
    },

    /**
     * Deep dive: stores the finished briefing where the console (and a reader)
     * can find it — `.data/deep-dives/story-<id>.md`, beside the editions.
     * Idempotent: the same story's briefing is overwritten, never duplicated.
     */
    async saveDeepDiveResult({ storyId, text }: { storyId: number; text: string }): Promise<{ path: string }> {
      const dir = join(deps.dataDir, 'deep-dives');
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `story-${storyId}.md`);
      writeFileSync(path, text);
      return { path };
    },
  };
}

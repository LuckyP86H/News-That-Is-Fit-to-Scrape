import { groupArticles, rankGroups } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { and, asc, eq, gte, isNull } from 'drizzle-orm';
import type { ActivityDeps } from './deps.ts';

export const MAX_STORIES_PER_EDITION = 20;
/** How far back (by first-seen time) an un-clustered article can still be grouped into an edition. */
export const CANDIDATE_WINDOW_HOURS = 36;

export function storyActivities(deps: ActivityDeps) {
  const { db } = deps;

  return {
    /**
     * Groups recent articles that aren't in a story yet into stories for this edition, and returns
     * every story ID of the edition. Safe to rerun: an article belongs to at most one story.
     */
    async clusterStories({ editionDate }: { editionDate: string }): Promise<number[]> {
      const existing = () =>
        db
          .select({ id: schema.stories.id })
          .from(schema.stories)
          .where(eq(schema.stories.editionDate, editionDate))
          .orderBy(asc(schema.stories.id))
          .all()
          .map((r) => r.id);

      const room = MAX_STORIES_PER_EDITION - existing().length;
      if (room <= 0) return existing();

      const since = new Date(deps.now().getTime() - CANDIDATE_WINDOW_HOURS * 3_600_000).toISOString();
      const candidates = db
        .select({
          id: schema.articles.id,
          title: schema.articles.title,
          sourceId: schema.articles.sourceId,
          publishedAt: schema.articles.publishedAt,
          firstSeenAt: schema.articles.firstSeenAt,
        })
        .from(schema.articles)
        .leftJoin(schema.storyArticles, eq(schema.storyArticles.articleId, schema.articles.id))
        .where(and(isNull(schema.storyArticles.articleId), gte(schema.articles.firstSeenAt, since)))
        .all()
        .map((a) => ({ ...a, seenAt: a.publishedAt ?? a.firstSeenAt }));

      const groups = rankGroups(groupArticles(candidates, { windowHours: CANDIDATE_WINDOW_HOURS }), room);
      db.transaction((tx) => {
        for (const group of groups) {
          const story = tx
            .insert(schema.stories)
            .values({ editionDate, headline: group.headline })
            .returning({ id: schema.stories.id })
            .get();
          for (const article of group.articles) {
            tx.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
          }
        }
      });
      return existing();
    },
  };
}

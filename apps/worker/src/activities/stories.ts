import { groupArticles, rankGroups } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { and, asc, eq, gte, inArray, isNull } from 'drizzle-orm';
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
     *
     * Step 10 (verdicts redesign): a Hacker News-owned article is a candidate
     * only with a recorded 'yes' relevance verdict in `hn_verdicts` — a 'no'
     * or 'ambiguous' verdict, and equally a check that never ran or failed
     * outright (no row), all exclude it, so the gate fails closed by
     * construction. First-party articles are never gated by verdicts: a
     * verdict recorded while Hacker News owned the URL does not follow the
     * article once its first-party feed has taken the row over.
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
          verdict: schema.hnVerdicts.verdict,
        })
        .from(schema.articles)
        .leftJoin(schema.storyArticles, eq(schema.storyArticles.articleId, schema.articles.id))
        .leftJoin(schema.hnVerdicts, eq(schema.hnVerdicts.canonicalUrl, schema.articles.canonicalUrl))
        .where(and(isNull(schema.storyArticles.articleId), gte(schema.articles.firstSeenAt, since)))
        .all()
        .filter((a) => a.sourceId !== 'hackernews' || a.verdict === 'yes')
        .map(({ verdict: _verdict, ...a }) => ({ ...a, seenAt: a.publishedAt ?? a.firstSeenAt }));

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

    /**
     * IDs of this edition's stories whose articles ALL have no usable text
     * (excerpt empty or whitespace-only). The real-world case is a Hacker
     * News link-only item (for example a link to a tweet): its article row
     * carries `excerpt: ''`, and summarizing it can only produce a summary
     * of nothing. The edition workflow calls this once after clustering,
     * behind its 'empty-source-skip' patch gate, and starts no child (hence
     * no model call) for the returned stories; it records them as dropped
     * with reason 'empty-source'. A story with no articles at all also
     * qualifies (vacuously, all of its articles lack usable text). Stories
     * of other editions are never listed. Cheap single read: one join over
     * the edition's story/articles rows, grouped in memory.
     */
    async listEmptySourceStoryIds({ editionDate }: { editionDate: string }): Promise<number[]> {
      const storyIds = db
        .select({ id: schema.stories.id })
        .from(schema.stories)
        .where(eq(schema.stories.editionDate, editionDate))
        .orderBy(asc(schema.stories.id))
        .all()
        .map((r) => r.id);
      if (storyIds.length === 0) return [];
      const rows = db
        .select({ storyId: schema.storyArticles.storyId, excerpt: schema.articles.excerpt })
        .from(schema.storyArticles)
        .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
        .where(inArray(schema.storyArticles.storyId, storyIds))
        .all();
      const usable = new Set<number>();
      for (const row of rows) {
        if (typeof row.excerpt === 'string' && row.excerpt.trim() !== '') usable.add(row.storyId);
      }
      return storyIds.filter((id) => !usable.has(id));
    },
  };
}

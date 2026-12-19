import {
  type ArticleGroup,
  assessGroupSufficiency,
  effectiveExcerptChars,
  groupArticles,
  rankGroups,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { and, asc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { ActivityDeps } from './deps.ts';
import { refuseUrl, THIN_EXCERPT_CHARS } from './pages.ts';

export const MAX_STORIES_PER_EDITION = 20;
export const RESERVE_POOL_SIZE = 35;
export const MIN_ZH_STORIES = 4;
export const MAX_PER_SOURCE = 5;
export const SOURCE_DECAY_HOURS = 6;
const RESERVE_MIN_ZH = 7;
const RESERVE_MAX_PER_SOURCE = 8;
/** How far back (by first-seen time) an un-clustered article can still be grouped into an edition. */
export const CANDIDATE_WINDOW_HOURS = 36;

export interface PoolCandidateGroup {
  headline: string;
  articleIds: number[];
}

export function storyActivities(deps: ActivityDeps) {
  const { db } = deps;

  const existingIds = (editionDate: string): number[] =>
    db
      .select({ id: schema.stories.id })
      .from(schema.stories)
      .where(eq(schema.stories.editionDate, editionDate))
      .orderBy(asc(schema.stories.id))
      .all()
      .map((r) => r.id);

  const loadCandidates = () => {
    const since = new Date(deps.now().getTime() - CANDIDATE_WINDOW_HOURS * 3_600_000).toISOString();
    return db
      .select({
        id: schema.articles.id,
        title: schema.articles.title,
        excerpt: schema.articles.excerpt,
        canonicalUrl: schema.articles.canonicalUrl,
        sourceId: schema.articles.sourceId,
        language: schema.sources.language,
        publishedAt: schema.articles.publishedAt,
        firstSeenAt: schema.articles.firstSeenAt,
        verdict: schema.hnVerdicts.verdict,
      })
      .from(schema.articles)
      .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
      .leftJoin(schema.storyArticles, eq(schema.storyArticles.articleId, schema.articles.id))
      .leftJoin(schema.hnVerdicts, eq(schema.hnVerdicts.canonicalUrl, schema.articles.canonicalUrl))
      .where(and(isNull(schema.storyArticles.articleId), gte(schema.articles.firstSeenAt, since)))
      .all()
      .filter((a) => a.sourceId !== 'hackernews' || a.verdict === 'yes')
      .map(({ verdict: _verdict, language, ...a }) => ({
        ...a,
        language: (language === 'zh' ? 'zh' : 'en') as 'en' | 'zh',
        seenAt: a.publishedAt ?? a.firstSeenAt,
      }));
  };

  /** Single-source 0-body links to un-scrapable hosts (`twitter.com`/`x.com`) can never yield grounded summaries. */
  const excludeUnenrichableZeroBody = <
    A extends { id: number; title: string; sourceId: string; seenAt: string; excerpt: string; canonicalUrl: string },
  >(
    groups: ArticleGroup<A>[],
  ): ArticleGroup<A>[] =>
    groups.filter(
      (g) =>
        !(
          g.articles.length === 1 &&
          g.articles[0]?.excerpt.trim() === '' &&
          refuseUrl(g.articles[0].canonicalUrl) !== null
        ),
    );

  return {
    /**
     * Groups recent articles that aren't in a story yet into stories for this edition, and returns
     * every story ID of the edition. Safe to rerun: an article belongs to at most one story.
     */
    async clusterStories({ editionDate }: { editionDate: string }): Promise<number[]> {
      const room = MAX_STORIES_PER_EDITION - existingIds(editionDate).length;
      if (room <= 0) return existingIds(editionDate);

      const candidates = loadCandidates();
      const grouped = excludeUnenrichableZeroBody(groupArticles(candidates, { windowHours: CANDIDATE_WINDOW_HOURS }));
      const groups = rankGroups(grouped, room, {
        minZh: Math.min(MIN_ZH_STORIES, room),
        maxPerSource: MAX_PER_SOURCE,
        sourceDecayHours: SOURCE_DECAY_HOURS,
      });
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
      return existingIds(editionDate);
    },

    /**
     * Phase 1 of reserve-pool selection: ranks up to `RESERVE_POOL_SIZE` (35)
     * candidate story groups WITHOUT locking `story_articles` rows yet, and
     * lists the thin-excerpt article IDs in that pool so the workflow can
     * enrich them before committing the final 20 stories.
     */
    async selectCandidatePool({
      editionDate,
    }: {
      editionDate: string;
    }): Promise<{ poolGroups: PoolCandidateGroup[]; thinArticleIds: number[] }> {
      const room = MAX_STORIES_PER_EDITION - existingIds(editionDate).length;
      if (room <= 0) return { poolGroups: [], thinArticleIds: [] };

      const candidates = loadCandidates();
      const grouped = excludeUnenrichableZeroBody(groupArticles(candidates, { windowHours: CANDIDATE_WINDOW_HOURS }));
      const poolLimit = Math.max(room, RESERVE_POOL_SIZE);
      const ranked = rankGroups(grouped, poolLimit, {
        minZh: Math.min(RESERVE_MIN_ZH, poolLimit),
        maxPerSource: RESERVE_MAX_PER_SOURCE,
        sourceDecayHours: SOURCE_DECAY_HOURS,
      });
      const poolGroups: PoolCandidateGroup[] = ranked.map((g) => ({
        headline: g.headline,
        articleIds: g.articles.map((a) => a.id),
      }));
      const thinSet = new Set<number>();
      for (const g of ranked) {
        for (const a of g.articles) {
          if (a.excerpt.length < THIN_EXCERPT_CHARS) thinSet.add(a.id);
        }
      }
      const thinArticleIds = [...thinSet].sort((a, b) => a - b);
      return { poolGroups, thinArticleIds };
    },

    /**
     * Phase 2 of reserve-pool selection: evaluates post-enrichment text sufficiency
     * across `poolGroups`, drops off-topic anecdote teasers, prioritizes full-body
     * stories (`>= 150` effective chars) ahead of thin/empty fallbacks while
     * preserving the bilingual floor and per-source cap, and commits up to
     * `MAX_STORIES_PER_EDITION` stories into `stories` + `story_articles`.
     */
    async commitSufficientStories({
      editionDate,
      poolGroups,
    }: {
      editionDate: string;
      poolGroups: PoolCandidateGroup[];
    }): Promise<number[]> {
      const room = MAX_STORIES_PER_EDITION - existingIds(editionDate).length;
      if (room <= 0 || poolGroups.length === 0) return existingIds(editionDate);

      const allIds = [...new Set(poolGroups.flatMap((g) => g.articleIds))];
      if (allIds.length === 0) return existingIds(editionDate);

      const rows = db
        .select({
          id: schema.articles.id,
          title: schema.articles.title,
          excerpt: schema.articles.excerpt,
          canonicalUrl: schema.articles.canonicalUrl,
          sourceId: schema.articles.sourceId,
          language: schema.sources.language,
          publishedAt: schema.articles.publishedAt,
          firstSeenAt: schema.articles.firstSeenAt,
          claimedStoryId: schema.storyArticles.storyId,
        })
        .from(schema.articles)
        .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
        .leftJoin(schema.storyArticles, eq(schema.storyArticles.articleId, schema.articles.id))
        .where(inArray(schema.articles.id, allIds))
        .all();

      const byId = new Map(
        rows
          .filter((r) => r.claimedStoryId === null)
          .map((r) => [
            r.id,
            {
              id: r.id,
              title: r.title,
              excerpt: r.excerpt,
              canonicalUrl: r.canonicalUrl,
              sourceId: r.sourceId,
              language: (r.language === 'zh' ? 'zh' : 'en') as 'en' | 'zh',
              seenAt: r.publishedAt ?? r.firstSeenAt,
            },
          ]),
      );

      type HydratedArticle = NonNullable<ReturnType<typeof byId.get>>;
      const tierFull: ArticleGroup<HydratedArticle>[] = [];
      const tierShortOnTopic: ArticleGroup<HydratedArticle>[] = [];
      const tierEmptyFallback: ArticleGroup<HydratedArticle>[] = [];

      for (const pg of poolGroups) {
        const articles = pg.articleIds.map((id) => byId.get(id)).filter((a): a is HydratedArticle => a !== undefined);
        if (articles.length === 0) continue;
        if (
          articles.length === 1 &&
          articles[0]?.excerpt.trim() === '' &&
          refuseUrl(articles[0].canonicalUrl) !== null
        ) {
          continue;
        }
        const check = assessGroupSufficiency(articles);
        if (check.ok) {
          tierFull.push({ headline: pg.headline, articles });
          continue;
        }
        // Off-topic RSS anecdote hooks (e.g. 1916 Piggly Wiggly on an AI shopping headline) never publish.
        if (check.reason === 'off-topic-teaser') continue;

        const combinedChars = effectiveExcerptChars(articles.map((a) => a.excerpt).join('\n'));
        if (combinedChars > 0) tierShortOnTopic.push({ headline: pg.headline, articles });
        else tierEmptyFallback.push({ headline: pg.headline, articles });
      }

      const isZhGroup = (g: ArticleGroup<HydratedArticle>) => g.articles.some((a) => a.language === 'zh');
      const zhTarget = Math.min(MIN_ZH_STORIES, room);
      const chosen: ArticleGroup<HydratedArticle>[] = [];
      for (const tier of [tierFull, tierShortOnTopic, tierEmptyFallback]) {
        const left = room - chosen.length;
        if (left <= 0 || tier.length === 0) continue;
        const chosenZh = chosen.filter(isZhGroup).length;
        chosen.push(
          ...rankGroups(tier, left, {
            minZh: Math.min(Math.max(0, zhTarget - chosenZh), left),
            maxPerSource: MAX_PER_SOURCE,
            sourceDecayHours: SOURCE_DECAY_HOURS,
          }),
        );
      }

      db.transaction((tx) => {
        for (const group of chosen) {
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
      return existingIds(editionDate);
    },
  };
}

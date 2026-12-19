import {
  type ArticleGroup,
  assessGroupSufficiency,
  type CandidateSkipReason,
  effectiveExcerptChars,
  groupArticles,
  rankGroups,
  type SkippedCandidate,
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

type GroupableShape = { id: number; title: string; sourceId: string; seenAt: string };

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
  const isUnenrichableZeroBody = (articles: readonly { excerpt: string; canonicalUrl: string }[]): boolean =>
    articles.length === 1 && articles[0]?.excerpt.trim() === '' && refuseUrl(articles[0].canonicalUrl) !== null;
  const excludeUnenrichableZeroBody = <A extends { excerpt: string; canonicalUrl: string } & GroupableShape>(
    groups: ArticleGroup<A>[],
  ): ArticleGroup<A>[] => groups.filter((g) => !isUnenrichableZeroBody(g.articles));
  const skippedEntry = (
    g: { headline: string; articles: readonly { sourceId: string }[] },
    reason: CandidateSkipReason,
  ): SkippedCandidate => ({ headline: g.headline, sourceId: g.articles[0]?.sourceId ?? '', reason });

  /**
   * What the edition already holds: its story count, how many carry a zh source, and its
   * single-source stories per source. A rerun that tops up an edition counts them against the
   * bilingual floor and the per-source cap instead of applying both again from zero.
   */
  const editionMix = (editionDate: string) => {
    const rows = db
      .select({ storyId: schema.stories.id, sourceId: schema.articles.sourceId, language: schema.sources.language })
      .from(schema.stories)
      .innerJoin(schema.storyArticles, eq(schema.storyArticles.storyId, schema.stories.id))
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
      .where(eq(schema.stories.editionDate, editionDate))
      .all();
    const byStory = new Map<number, { sources: Set<string>; zh: boolean }>();
    for (const r of rows) {
      const entry = byStory.get(r.storyId) ?? { sources: new Set<string>(), zh: false };
      entry.sources.add(r.sourceId);
      entry.zh ||= r.language === 'zh';
      byStory.set(r.storyId, entry);
    }
    const sourceCounts = new Map<string, number>();
    let zh = 0;
    for (const { sources, zh: isZh } of byStory.values()) {
      if (isZh) zh++;
      const [only] = sources;
      if (sources.size === 1 && only) sourceCounts.set(only, (sourceCounts.get(only) ?? 0) + 1);
    }
    return { zh, sourceCounts };
  };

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
    }): Promise<{ poolGroups: PoolCandidateGroup[]; thinArticleIds: number[]; skipped: SkippedCandidate[] }> {
      const room = MAX_STORIES_PER_EDITION - existingIds(editionDate).length;
      if (room <= 0) return { poolGroups: [], thinArticleIds: [], skipped: [] };

      const candidates = loadCandidates();
      const grouped = groupArticles(candidates, { windowHours: CANDIDATE_WINDOW_HOURS });
      const poolLimit = Math.max(room, RESERVE_POOL_SIZE);
      const poolOptions = {
        minZh: Math.min(RESERVE_MIN_ZH, poolLimit),
        maxPerSource: RESERVE_MAX_PER_SOURCE,
        sourceDecayHours: SOURCE_DECAY_HOURS,
      };
      const ranked = rankGroups(excludeUnenrichableZeroBody(grouped), poolLimit, poolOptions);
      // Recorded for the operator: unreadable 0-body links that would have ranked into the pool.
      const skipped = rankGroups(grouped, poolLimit, poolOptions)
        .filter((g) => isUnenrichableZeroBody(g.articles))
        .map((g) => skippedEntry(g, 'unreadable-host'));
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
      return { poolGroups, thinArticleIds, skipped };
    },

    /**
     * Phase 2 of reserve-pool selection: evaluates post-enrichment text sufficiency
     * across `poolGroups` and commits up to `MAX_STORIES_PER_EDITION` stories into
     * `stories` + `story_articles`. Grounded groups (`>= 150` effective chars, not an
     * off-topic teaser) come first; thin on-topic groups only fill what is left. A group
     * with no text at all after its page fetch — a title-only story, the 2026-12-16
     * story-338 shape — is never committed: it stays unclaimed, so the next edition can
     * retry the fetch. The bilingual floor and the per-source cap count the stories the
     * edition already holds and the ones taken from the grounded tier. Every group the
     * gate keeps out is returned in `skipped` with its reason.
     */
    async commitSufficientStories({
      editionDate,
      poolGroups,
    }: {
      editionDate: string;
      poolGroups: PoolCandidateGroup[];
    }): Promise<{ storyIds: number[]; skipped: SkippedCandidate[] }> {
      const allIds = [...new Set(poolGroups.flatMap((g) => g.articleIds))];
      if (allIds.length === 0) return { storyIds: existingIds(editionDate), skipped: [] };
      const room = MAX_STORIES_PER_EDITION - existingIds(editionDate).length;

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
      const tierThin: ArticleGroup<HydratedArticle>[] = [];
      const skipped: SkippedCandidate[] = [];

      for (const pg of poolGroups) {
        const articles = pg.articleIds.map((id) => byId.get(id)).filter((a): a is HydratedArticle => a !== undefined);
        // Claimed meanwhile by another edition, or by this one on a retried commit.
        if (articles.length === 0) continue;
        const group = { headline: pg.headline, articles };
        if (isUnenrichableZeroBody(articles)) {
          skipped.push(skippedEntry(group, 'unreadable-host'));
          continue;
        }
        const check = assessGroupSufficiency(articles);
        if (check.ok) tierFull.push(group);
        // Off-topic RSS anecdote hooks (e.g. a 1910s shop anecdote on an AI headline) never publish.
        else if (check.reason === 'off-topic-teaser') skipped.push(skippedEntry(group, 'off-topic-teaser'));
        // No text at all after the page fetch: a title-only story has nothing to ground it.
        else if (effectiveExcerptChars(articles.map((a) => a.excerpt).join('\n')) === 0) {
          skipped.push(skippedEntry(group, 'empty'));
        } else tierThin.push(group);
      }

      const isZhGroup = (g: ArticleGroup<HydratedArticle>) => g.articles.some((a) => a.language === 'zh');
      const { zh: existingZh, sourceCounts } = editionMix(editionDate);
      let zhChosen = existingZh;
      const chosen: ArticleGroup<HydratedArticle>[] = [];
      for (const tier of [tierFull, tierThin]) {
        const left = room - chosen.length;
        if (left <= 0 || tier.length === 0) continue;
        const picked = rankGroups(tier, left, {
          minZh: Math.min(Math.max(0, MIN_ZH_STORIES - zhChosen), left),
          maxPerSource: MAX_PER_SOURCE,
          sourceDecayHours: SOURCE_DECAY_HOURS,
          sourceCounts,
        });
        for (const g of picked) {
          if (isZhGroup(g)) zhChosen++;
          const sources = new Set(g.articles.map((a) => a.sourceId));
          const [only] = sources;
          if (sources.size === 1 && only) sourceCounts.set(only, (sourceCounts.get(only) ?? 0) + 1);
        }
        chosen.push(...picked);
      }
      const chosenSet = new Set(chosen);
      for (const g of tierThin) if (!chosenSet.has(g)) skipped.push(skippedEntry(g, 'thin'));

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
      return { storyIds: existingIds(editionDate), skipped };
    },
  };
}

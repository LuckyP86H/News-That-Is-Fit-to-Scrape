// What an episode is made from, read from the database: one edition, or the
// published editions of a week.
import {
  type EpisodeMaterial,
  type EpisodeStory,
  type EpisodeWord,
  type PodcastLanguage,
  saysNothing,
} from '@newsroom/core';
import { type Db, editionSummaries, getEditionStories, schema } from '@newsroom/core/db';
import { and, asc, between, desc, eq, lt } from 'drizzle-orm';

/** Article text given to the writer and the checker, per article. */
const MAX_EXCERPT_CHARS = 3000;
const MAX_ARTICLES = 6;

/**
 * Stories a weekly episode's producer chooses from: the week's most important,
 * then most covered. Enough for 3 deep and 4 brief with room to choose, and a
 * prompt about the size of a busy day's.
 */
export const WEEKLY_CANDIDATES = 12;

/** StorySummary's default importance, for summaries stored before it was scored. */
const DEFAULT_IMPORTANCE = 3;

/** The published editions from `fromDate` to `toDate`, oldest first. */
export function publishedEditionDates(db: Db, fromDate: string, toDate: string): string[] {
  return db
    .select({ date: schema.editions.date })
    .from(schema.editions)
    .where(and(between(schema.editions.date, fromDate, toDate), eq(schema.editions.status, 'published')))
    .orderBy(asc(schema.editions.date))
    .all()
    .map((e) => e.date);
}

type StoryRow = ReturnType<typeof getEditionStories>[number] & { storyId: number; editionDate?: string };

/** One edition's stories that can be talked about: a story saying there was nothing to summarize is left out, as on the pages. */
function editionRows(db: Db, date: string): StoryRow[] {
  return getEditionStories(db, date).flatMap((s) =>
    s.storyId === undefined || saysNothing(s) ? [] : [{ ...s, storyId: s.storyId }],
  );
}

/**
 * The week's candidates: most important first, then most sources, then a
 * story's rank inside its own edition, so ties spread over the week instead of
 * all coming from one day. Importance is mostly 3 (verified on 2026-11-25 to
 * 12-01), so without the rank the latest edition took every place.
 */
function weekRows(db: Db, fromDate: string, toDate: string): StoryRow[] {
  // A summary from before importance was scored counts as the writer's default.
  const importance = (s: StoryRow) => s.importance ?? DEFAULT_IMPORTANCE;
  const byQuality = (a: StoryRow, b: StoryRow) => importance(b) - importance(a) || b.sources.length - a.sources.length;
  return publishedEditionDates(db, fromDate, toDate)
    .flatMap((editionDate) =>
      editionRows(db, editionDate)
        .sort(byQuality)
        .map((s, rank) => ({ ...s, editionDate, rank })),
    )
    .sort(
      (a, b) =>
        byQuality(a, b) ||
        a.rank - b.rank ||
        (b.editionDate ?? '').localeCompare(a.editionDate ?? '') ||
        a.storyId - b.storyId,
    )
    .slice(0, WEEKLY_CANDIDATES)
    .map(({ rank: _rank, ...story }) => story);
}

/**
 * The material for one episode. With `fromDate`, a weekly episode: the
 * week's top stories from every published edition from `fromDate` to `date`.
 */
export function loadEpisodeMaterial(
  db: Db,
  date: string,
  language: PodcastLanguage,
  fromDate?: string,
): EpisodeMaterial {
  const rows = fromDate ? weekRows(db, fromDate, date) : editionRows(db, date);
  const stories: EpisodeStory[] = rows.map((story) => ({
    storyId: story.storyId,
    headlineEn: story.headlineEn,
    summaryEn: story.summaryEn,
    whyEn: story.whyEn ?? '',
    headlineZh: story.headlineZh,
    summaryZh: story.summaryZh,
    whyZh: story.whyZh ?? '',
    ...(story.category ? { category: story.category } : {}),
    ...(story.importance ? { importance: story.importance } : {}),
    ...(story.editionDate ? { editionDate: story.editionDate } : {}),
    sources: db
      .select({
        name: schema.sources.name,
        url: schema.articles.canonicalUrl,
        title: schema.articles.title,
        excerpt: schema.articles.excerpt,
      })
      .from(schema.storyArticles)
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .innerJoin(schema.sources, eq(schema.sources.id, schema.articles.sourceId))
      .where(eq(schema.storyArticles.storyId, story.storyId))
      .orderBy(asc(schema.storyArticles.articleId))
      .all()
      .slice(0, MAX_ARTICLES)
      .map((a) => ({ ...a, excerpt: a.excerpt.slice(0, MAX_EXCERPT_CHARS) })),
  }));

  // The word of the day comes only from cards the vocabulary check passed, as
  // the page would show them. A summary that predates the check offers no word,
  // though its cards are still shown.
  const shown = new Map(rows.map((story) => [story.storyId, story.vocabulary] as const));
  const editions = fromDate ? [...new Set(rows.flatMap((r) => (r.editionDate ? [r.editionDate] : [])))] : [date];
  const words: EpisodeWord[] = editions.flatMap((edition) =>
    [...editionSummaries(db, edition).values()].flatMap((summary) =>
      summary.vocabularyState === 'checked'
        ? (shown.get(summary.storyId) ?? []).map((card) => ({ storyId: summary.storyId, ...card }))
        : [],
    ),
  );

  const earlier = db
    .select()
    .from(schema.episodes)
    .where(
      and(
        eq(schema.episodes.language, language),
        eq(schema.episodes.status, 'ready'),
        lt(schema.episodes.date, fromDate ?? date),
      ),
    )
    .orderBy(desc(schema.episodes.date))
    .limit(2)
    .all();

  return {
    date,
    ...(fromDate ? { fromDate } : {}),
    stories,
    words,
    recentEpisodes: earlier.flatMap((e) => {
      if (!e.meta) return [];
      // The first lines of the welcome, so the next one can open another way.
      const opening = (e.meta.transcript ?? [])
        .filter((line) => line.kind === 'greeting')
        .slice(0, 2)
        .map((line) => line.text)
        .join(' ');
      return [{ date: e.date, title: e.meta.title, ...(opening ? { opening } : {}) }];
    }),
    firstEpisode: earlier.length === 0,
  };
}

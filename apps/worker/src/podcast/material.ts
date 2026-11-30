// What one day's episode is made from, read from the database.
import {
  type EpisodeMaterial,
  type EpisodeStory,
  type EpisodeWord,
  type PodcastLanguage,
  saysNothing,
} from '@newsroom/core';
import { type Db, editionSummaries, getEditionStories, schema } from '@newsroom/core/db';
import { and, asc, desc, eq, lt } from 'drizzle-orm';

/** Article text given to the writer and the checker, per article. */
const MAX_EXCERPT_CHARS = 3000;
const MAX_ARTICLES = 6;

export function loadEpisodeMaterial(db: Db, date: string, language: PodcastLanguage): EpisodeMaterial {
  // A story that says there was nothing to summarize is not discussed, as the pages leave it out.
  const rows = getEditionStories(db, date).flatMap((s) =>
    s.storyId === undefined || saysNothing(s) ? [] : [{ ...s, storyId: s.storyId }],
  );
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
  const words: EpisodeWord[] = [...editionSummaries(db, date).values()].flatMap((summary) =>
    summary.vocabularyState === 'checked'
      ? (shown.get(summary.storyId) ?? []).map((card) => ({ storyId: summary.storyId, ...card }))
      : [],
  );

  const earlier = db
    .select()
    .from(schema.episodes)
    .where(
      and(eq(schema.episodes.language, language), eq(schema.episodes.status, 'ready'), lt(schema.episodes.date, date)),
    )
    .orderBy(desc(schema.episodes.date))
    .limit(2)
    .all();

  return {
    date,
    stories,
    words,
    recentEpisodes: earlier.flatMap((e) => (e.meta ? [{ date: e.date, title: e.meta.title }] : [])),
    firstEpisode: earlier.length === 0,
  };
}

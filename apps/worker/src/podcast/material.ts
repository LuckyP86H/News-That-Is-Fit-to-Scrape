// What one day's episode is made from, read from the database.
import type { EpisodeMaterial, EpisodeStory, EpisodeWord, PodcastLanguage } from '@newsroom/core';
import { type Db, editionSummaries, getEditionStories, schema } from '@newsroom/core/db';
import { and, asc, desc, eq, lt } from 'drizzle-orm';

/** Article text given to the writer and the checker, per article. */
const MAX_EXCERPT_CHARS = 3000;
const MAX_ARTICLES = 6;

export function loadEpisodeMaterial(db: Db, date: string, language: PodcastLanguage): EpisodeMaterial {
  const rows = getEditionStories(db, date).flatMap((s) =>
    s.storyId === undefined ? [] : [{ ...s, storyId: s.storyId }],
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

  // The word of the day comes only from cards the vocabulary check passed: a
  // summary that predates the check has no verdicts and offers no word.
  const words: EpisodeWord[] = [...editionSummaries(db, date).values()].flatMap((summary) =>
    db
      .select()
      .from(schema.vocabularyVerdicts)
      .where(
        and(
          eq(schema.vocabularyVerdicts.storyId, summary.storyId),
          eq(schema.vocabularyVerdicts.promptVersion, summary.promptVersion),
          eq(schema.vocabularyVerdicts.status, 'passed'),
        ),
      )
      .orderBy(asc(schema.vocabularyVerdicts.position))
      .all()
      .map((v) => ({ storyId: v.storyId, term: v.term, definitionEn: v.definitionEn, glossZh: v.glossZh })),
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

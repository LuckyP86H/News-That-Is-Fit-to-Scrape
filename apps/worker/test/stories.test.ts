import { schema } from '@newsroom/core/db';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { NOW, testDeps } from './helpers.ts';

function seed(deps: ReturnType<typeof testDeps>) {
  const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
  deps.db
    .insert(schema.articles)
    .values([
      {
        sourceId: 'verge-ai',
        canonicalUrl: 'https://a.test/1',
        title: 'Nvidia reports record revenue on AI chip demand',
        firstSeenAt: at(2),
      },
      {
        sourceId: 'techcrunch-ai',
        canonicalUrl: 'https://b.test/1',
        title: 'Nvidia record revenue on strong AI chip demand',
        firstSeenAt: at(1),
      },
      {
        sourceId: 'openai',
        canonicalUrl: 'https://c.test/1',
        title: 'OpenAI announces a new reasoning model',
        firstSeenAt: at(3),
      },
      {
        sourceId: 'openai',
        canonicalUrl: 'https://c.test/old',
        title: 'Something from last week',
        firstSeenAt: at(24 * 7),
      },
    ])
    .run();
}

describe('clusterStories', () => {
  test('groups the same event across sources, skips old articles, and is safe to rerun', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seed(deps);

    const ids = await acts.clusterStories({ editionDate: '2026-11-22' });
    expect(ids).toHaveLength(2); // the Nvidia pair is one story; the week-old article is ignored

    const links = deps.db.select().from(schema.storyArticles).all();
    expect(links).toHaveLength(3);

    expect(await acts.clusterStories({ editionDate: '2026-11-22' })).toEqual(ids);
    expect(deps.db.select().from(schema.storyArticles).all()).toHaveLength(3);
  });
});

describe('listEmptySourceStoryIds (LEARNING.md proposal 1: empty-source skip)', () => {
  function seedStories(deps: ReturnType<typeof testDeps>) {
    // Sources are seeded by listSources() in the test body before this runs.
    const article = (sourceId: string, url: string, excerpt: string) =>
      deps.db
        .insert(schema.articles)
        .values({ sourceId, canonicalUrl: url, title: `Title ${url}`, excerpt })
        .returning({ id: schema.articles.id })
        .get().id;
    const story = (editionDate: string, headline: string, articleIds: number[]) => {
      const id = deps.db
        .insert(schema.stories)
        .values({ editionDate, headline })
        .returning({ id: schema.stories.id })
        .get().id;
      for (const articleId of articleIds) deps.db.insert(schema.storyArticles).values({ storyId: id, articleId }).run();
      return id;
    };
    // HN-style link-only: a single article with excerpt '' (a link to a tweet).
    const linkOnly = story('2026-11-22', 'link only', [article('hackernews', 'https://x.test/link-only', '')]);
    // Whitespace-only excerpt is equally unusable.
    const whitespace = story('2026-11-22', 'whitespace', [article('hackernews', 'https://x.test/ws', '  \n\t ')]);
    // One usable excerpt among empties saves the story.
    const mixed = story('2026-11-22', 'mixed', [
      article('hackernews', 'https://x.test/mixed-empty', ''),
      article('verge-ai', 'https://x.test/mixed-full', 'Real excerpt text.'),
    ]);
    const normal = story('2026-11-22', 'normal', [article('verge-ai', 'https://x.test/normal', 'Some text.')]);
    // Same empty shape, but another edition: must not be listed for 2026-11-22.
    const otherEdition = story('2026-11-23', 'other edition', [article('hackernews', 'https://x.test/other', '')]);
    return { linkOnly, whitespace, mixed, normal, otherEdition };
  }

  test('lists only all-empty stories of the requested edition', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const ids = seedStories(deps);

    const listed = await acts.listEmptySourceStoryIds({ editionDate: '2026-11-22' });
    expect(listed).toEqual([ids.linkOnly, ids.whitespace]);
    expect(listed).not.toContain(ids.mixed);
    expect(listed).not.toContain(ids.normal);
    expect(listed).not.toContain(ids.otherEdition);

    expect(await acts.listEmptySourceStoryIds({ editionDate: '2026-11-23' })).toEqual([ids.otherEdition]);
    expect(await acts.listEmptySourceStoryIds({ editionDate: '2026-11-24' })).toEqual([]);
  });
});

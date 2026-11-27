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

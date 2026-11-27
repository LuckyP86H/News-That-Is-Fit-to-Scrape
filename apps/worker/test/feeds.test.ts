import { readFileSync } from 'node:fs';
import { SOURCES } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { eq } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { normalizeFeed } from '../src/activities/feeds.ts';
import { createActivities } from '../src/activities/index.ts';
import { fixtureFetch, NOW, testDeps } from './helpers.ts';

const fixture = (id: string) => readFileSync(new URL(`./fixtures/${id}.xml`, import.meta.url), 'utf8');

describe('normalizeFeed', () => {
  // RSS/Atom sources only: Hacker News is an API source (Step 10) with its own parser tests in hackernews.test.ts.
  test.each(SOURCES.filter((s) => s.kind === 'rss').map((s) => s.id))(
    'parses the %s fixture into 3 items with title, URL and date',
    (id) => {
      const items = normalizeFeed(fixture(id));
      expect(items).toHaveLength(3);
      for (const item of items) {
        expect(item.title.length).toBeGreaterThan(0);
        expect(item.url).toMatch(/^https:\/\//);
        expect(item.publishedAt).not.toBeNull();
      }
    },
  );

  test('unwraps Atom { value } text fields (The Verge)', () => {
    const [first] = normalizeFeed(fixture('verge-ai'));
    expect(typeof first?.title).toBe('string');
    expect(first?.title).not.toContain('[object');
  });

  test('keeps Chinese titles intact (量子位)', () => {
    const [first] = normalizeFeed(fixture('qbitai'));
    expect(first?.title).toMatch(/\p{Script=Han}/u);
  });

  test('decodes numeric character references in titles and excerpts', () => {
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title><link>https://a.test</link><description>d</description>
<item><title>Models &amp;#8212; then and now&amp;#x2026;</title><link>https://a.test/x</link><description>It&amp;#8217;s here &amp;#99999999;</description><pubDate>Sun, 22 Nov 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;
    const [item] = normalizeFeed(rss);
    expect(item?.title).toBe('Models — then and now…');
    expect(item?.excerpt).toBe('It’s here &#99999999;');
  });
});

describe('fetchFeed', () => {
  test('inserts every fixture item once; a second fetch inserts nothing', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    const ids = await acts.listSources();
    expect(ids).toHaveLength(SOURCES.length);

    const first = await Promise.all(ids.map((sourceId) => acts.fetchFeed({ sourceId })));
    expect(first.reduce((n, r) => n + r.inserted, 0)).toBe(SOURCES.length * 3);
    const again = await Promise.all(ids.map((sourceId) => acts.fetchFeed({ sourceId })));
    expect(again.reduce((n, r) => n + r.inserted, 0)).toBe(0);
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(SOURCES.length * 3);
  });

  test('stores the ETag and sends it back as If-None-Match; 304 means nothing new', async () => {
    const seen: Record<string, string | null> = {};
    const deps = testDeps();
    const base = fixtureFetch();
    deps.fetch = (async (url, init) => {
      const etag = new Headers(init?.headers).get('If-None-Match');
      seen[String(url)] = etag;
      return etag ? new Response(null, { status: 304 }) : base(url, init);
    }) as typeof fetch;
    const acts = createActivities(deps);
    await acts.listSources();
    await acts.fetchFeed({ sourceId: 'openai' });
    const second = await acts.fetchFeed({ sourceId: 'openai' });
    expect(seen['https://openai.com/news/rss.xml']).toBe('"openai-v1"');
    expect(second).toMatchObject({ notModified: true, inserted: 0 });
  });

  test('ignores items older than maxItemAgeHours (feeds that return their whole archive)', async () => {
    const acts = createActivities(testDeps({ maxItemAgeHours: 1, now: () => NOW }));
    await acts.listSources();
    const result = await acts.fetchFeed({ sourceId: 'openai' });
    expect(result.itemsInFeed).toBe(3);
    expect(result.itemsRecent).toBe(0);
  });

  test('404 fails non-retryably as FeedNotFound', async () => {
    const acts = createActivities(
      testDeps({ fetch: fixtureFetch({ 'https://www.qbitai.com/feed': () => new Response('gone', { status: 404 }) }) }),
    );
    await acts.listSources();
    const err = await acts.fetchFeed({ sourceId: 'qbitai' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApplicationFailure);
    expect(err).toMatchObject({ type: 'FeedNotFound', nonRetryable: true });
  });

  test('503 and network errors throw ordinary errors, which Temporal retries', async () => {
    const acts = createActivities(
      testDeps({
        fetch: fixtureFetch({ 'https://www.qbitai.com/feed': () => new Response('busy', { status: 503 }) }),
      }),
    );
    await acts.listSources();
    const err = await acts.fetchFeed({ sourceId: 'qbitai' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApplicationFailure);
  });

  test('an unparseable feed fails non-retryably as FeedParseError', async () => {
    const acts = createActivities(
      testDeps({
        fetch: fixtureFetch({ 'https://openai.com/news/rss.xml': () => new Response('<html>blocked</html>') }),
      }),
    );
    await acts.listSources();
    await expect(acts.fetchFeed({ sourceId: 'openai' })).rejects.toMatchObject({
      type: 'FeedParseError',
      nonRetryable: true,
    });
  });
});

describe('listSources', () => {
  test('deactivates a source dropped from the code list and stops returning it', async () => {
    const deps = testDeps();
    deps.db
      .insert(schema.sources)
      .values({ id: 'retired', name: 'Retired', feedUrl: 'https://retired.test/feed', language: 'en' })
      .run();
    const ids = await createActivities(deps).listSources();
    expect(ids).not.toContain('retired');
    expect(ids).toHaveLength(SOURCES.length);
    const row = deps.db.select().from(schema.sources).where(eq(schema.sources.id, 'retired')).get();
    expect(row?.active).toBe(false);
  });
});

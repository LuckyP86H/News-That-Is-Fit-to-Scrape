import { readFileSync } from 'node:fs';
import { parseAiRelevance } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, test } from 'vitest';
import { normalizeHackerNewsItem, parseHackerNewsTopStories } from '../src/activities/feeds.ts';
import { createActivities } from '../src/activities/index.ts';
import { mockModel, NOW, testDeps } from './helpers.ts';

// Step 10: Hacker News as a source (public Firebase API, no key), with the
// cheap llm-queue relevance check ("is this about AI?") filtering candidates
// before clustering. Ambiguous answers are NOT AI — see parseAiRelevance.

const itemFixture = JSON.parse(
  readFileSync(new URL('./fixtures/hackernews-item-101.json', import.meta.url), 'utf8'),
) as unknown;

describe('Hacker News parsing', () => {
  test('parses the top-stories ID list, dropping non-numbers', () => {
    expect(parseHackerNewsTopStories('[101, 102, "x", null, 103]')).toEqual([101, 102, 103]);
    expect(parseHackerNewsTopStories('{"not":"a list"}')).toEqual([]);
  });

  test('normalizes the item fixture: title, URL, excerpt and publish time', () => {
    const item = normalizeHackerNewsItem(itemFixture);
    expect(item).toEqual({
      url: 'https://example.com/openai-ai-model',
      title: 'OpenAI releases a new AI model for science',
      excerpt: 'A new model for research.',
      publishedAt: '2026-11-22T10:00:00.000Z',
    });
  });

  test('drops deleted, dead, non-story and title-less items', () => {
    const base = { id: 1, type: 'story', title: 'Something', time: 1795341600 };
    expect(normalizeHackerNewsItem({ ...base, deleted: true })).toBeNull();
    expect(normalizeHackerNewsItem({ ...base, dead: true })).toBeNull();
    expect(normalizeHackerNewsItem({ ...base, type: 'job' })).toBeNull();
    expect(normalizeHackerNewsItem({ ...base, title: '' })).toBeNull();
    expect(normalizeHackerNewsItem(null)).toBeNull();
  });

  test('an item without its own URL links to its Hacker News page, and HTML text is stripped', () => {
    const item = normalizeHackerNewsItem({
      id: 42,
      type: 'story',
      title: 'Ask HN: which LLM do you run locally?',
      text: '<p>I run <b>qwen</b> locally.</p>',
      time: 1795341600,
    });
    expect(item?.url).toBe('https://news.ycombinator.com/item?id=42');
    expect(item?.excerpt).toBe('I run qwen locally.');
  });
});

describe('parseAiRelevance', () => {
  test('clear yes and no, case and punctuation tolerant', () => {
    expect(parseAiRelevance('yes')).toBe('yes');
    expect(parseAiRelevance('Yes.')).toBe('yes');
    expect(parseAiRelevance('no')).toBe('no');
    expect(parseAiRelevance('NO — it is about hiking')).toBe('no');
  });

  test('anything else is ambiguous', () => {
    expect(parseAiRelevance('maybe, it mentions AI once')).toBe('ambiguous');
    expect(parseAiRelevance('')).toBe('ambiguous');
    expect(parseAiRelevance('{"headlineEn": "not a verdict"}')).toBe('ambiguous');
  });
});

describe('fetchFeed for Hacker News', () => {
  test('inserts the fixture items once; a second fetch inserts nothing', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const first = await acts.fetchFeed({ sourceId: 'hackernews' });
    expect(first).toMatchObject({ sourceId: 'hackernews', itemsInFeed: 3, itemsRecent: 3, inserted: 3 });
    const again = await acts.fetchFeed({ sourceId: 'hackernews' });
    expect(again.inserted).toBe(0);
    const rows = deps.db.select().from(schema.articles).all();
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.sourceId === 'hackernews')).toBe(true);
  });

  test('recency filters before the cap: stale items at the top cannot crowd out recent ones', async () => {
    // Top list: two stale stories first, then two recent ones. With a cap of
    // 2 and the RSS order (filter, then slice) the recent pair is inserted;
    // the old slice-then-filter order would have inserted nothing.
    const stale = Math.floor(Date.parse('2026-11-10T12:00:00Z') / 1000);
    const fresh = Math.floor(Date.parse('2026-11-22T10:00:00Z') / 1000);
    const items: Record<number, unknown> = {
      301: { id: 301, type: 'story', title: 'Stale AI story one', url: 'https://example.com/stale-1', time: stale },
      302: { id: 302, type: 'story', title: 'Stale AI story two', url: 'https://example.com/stale-2', time: stale },
      303: { id: 303, type: 'story', title: 'Fresh AI story one', url: 'https://example.com/fresh-1', time: fresh },
      304: { id: 304, type: 'story', title: 'Fresh AI story two', url: 'https://example.com/fresh-2', time: fresh },
    };
    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/topstories.json')) return Response.json([301, 302, 303, 304]);
      const m = url.match(/\/item\/(\d+)\.json$/);
      if (m) return Response.json(items[Number(m[1])]);
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;
    const deps = testDeps({ fetch: fetchFn, maxItemsPerFeed: 2, maxItemAgeHours: 48 });
    const acts = createActivities(deps);
    await acts.listSources();
    const result = await acts.fetchFeed({ sourceId: 'hackernews' });
    expect(result).toMatchObject({ itemsInFeed: 4, itemsRecent: 2, inserted: 2 });
    const titles = deps.db
      .select()
      .from(schema.articles)
      .all()
      .map((a) => a.title);
    expect(titles).toEqual(['Fresh AI story one', 'Fresh AI story two']);
  });

  test('listHackerNewsArticleIds returns exactly the un-clustered HN candidates', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    await acts.fetchFeed({ sourceId: 'hackernews' });
    await acts.fetchFeed({ sourceId: 'openai' });
    const ids = await acts.listHackerNewsArticleIds();
    expect(ids).toHaveLength(3);
    const hnIds = deps.db
      .select()
      .from(schema.articles)
      .all()
      .filter((a) => a.sourceId === 'hackernews')
      .map((a) => a.id);
    expect([...ids].sort()).toEqual([...hnIds].sort());
  });

  test('listHackerNewsArticleIds drops candidates older than the clustering window', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const stale = deps.db
      .insert(schema.articles)
      .values({
        sourceId: 'hackernews',
        canonicalUrl: 'https://example.com/stale-hn-story',
        title: 'Stale HN story',
        excerpt: 'Kept by an earlier check, never clustered.',
        publishedAt: NOW.toISOString(),
        // First seen 48 hours before NOW: outside clusterStories' 36-hour
        // candidate window, so it must not be re-checked.
        firstSeenAt: new Date(NOW.getTime() - 48 * 3_600_000).toISOString(),
      })
      .returning({ id: schema.articles.id })
      .get();
    await acts.fetchFeed({ sourceId: 'hackernews' });
    const ids = await acts.listHackerNewsArticleIds();
    expect(ids).toHaveLength(3);
    expect(ids).not.toContain(stale.id);
  });
});

function seedCandidate(deps: ReturnType<typeof testDeps>, title: string): number {
  return deps.db
    .insert(schema.articles)
    .values({
      sourceId: 'hackernews',
      canonicalUrl: `https://example.com/${title.toLowerCase().replace(/[^a-z]+/g, '-')}`,
      title,
      excerpt: 'An excerpt.',
      publishedAt: NOW.toISOString(),
      firstSeenAt: NOW.toISOString(),
    })
    .returning({ id: schema.articles.id })
    .get().id;
}

describe('checkHackerNewsArticle (the relevance activity)', () => {
  test("a clear 'yes' keeps the article and records the verdict and an hn-filter call", async () => {
    const deps = testDeps({ model: mockModel('yes') });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = seedCandidate(deps, 'OpenAI releases a new AI model');
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId });
    expect(result).toEqual({ articleId, verdict: 'yes', isAi: true });
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(1);
    expect(deps.db.select().from(schema.hnVerdicts).all()).toMatchObject([
      { canonicalUrl: 'https://example.com/openai-releases-a-new-ai-model', verdict: 'yes' },
    ]);
    const calls = deps.db.select().from(schema.llmCalls).all();
    expect(calls).toMatchObject([{ purpose: 'hn-filter', ok: true, storyId: null }]);
  });

  test("a clear 'no' records the verdict and keeps the article, but it stops being a candidate", async () => {
    const deps = testDeps({ model: mockModel('no') });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = seedCandidate(deps, 'A new hiking trail opens in Vermont');
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId });
    expect(result).toEqual({ articleId, verdict: 'no', isAi: false });
    // Nothing is deleted: the article row and the verdict both survive, and
    // the verdict is what excludes the article — from the candidate list
    // here, and from clustering in the clusterStories test below.
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(1);
    expect(deps.db.select().from(schema.hnVerdicts).all()).toMatchObject([
      { canonicalUrl: 'https://example.com/a-new-hiking-trail-opens-in-vermont', verdict: 'no' },
    ]);
    expect(await acts.listHackerNewsArticleIds()).toEqual([]);
  });

  test('an ambiguous answer is treated as not AI (fail closed) and still recorded', async () => {
    const deps = testDeps({ model: mockModel('It might be, in part.') });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = seedCandidate(deps, 'A database release with an AI sidebar');
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId });
    expect(result).toEqual({ articleId, verdict: 'ambiguous', isAi: false });
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(1);
    expect(deps.db.select().from(schema.hnVerdicts).all()).toMatchObject([{ verdict: 'ambiguous' }]);
    expect(deps.db.select().from(schema.llmCalls).all()).toMatchObject([{ purpose: 'hn-filter', ok: true }]);
  });

  test('a missing article is a no-op no and writes no verdict row (no URL is known)', async () => {
    const deps = testDeps({ model: mockModel('yes') });
    const acts = createActivities(deps);
    await acts.listSources();
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId: 9999 });
    expect(result).toEqual({ articleId: 9999, verdict: 'no', isAi: false });
    expect(deps.db.select().from(schema.llmCalls).all()).toHaveLength(0);
    expect(deps.db.select().from(schema.hnVerdicts).all()).toHaveLength(0);
  });
});

describe('the verdicts redesign (HN/RSS collision, check-once, clustering gate)', () => {
  test('HN first, RSS second on one URL: the first-party row takes over, a no verdict cannot remove it, and it still clusters', async () => {
    const sharedUrl = 'https://example.com/shared-story';
    const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>OpenAI News</title><link>https://openai.com</link><description>d</description>
<item><title>Shared story, first-party edition</title><link>${sharedUrl}</link><description>From the first-party feed.</description><pubDate>Sun, 22 Nov 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;
    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/topstories.json')) return Response.json([401]);
      if (url.endsWith('/item/401.json')) {
        return Response.json({
          id: 401,
          type: 'story',
          title: 'Shared story, HN edition',
          url: sharedUrl,
          text: 'From Hacker News.',
          time: 1795341600,
        });
      }
      if (url === 'https://openai.com/news/rss.xml') return new Response(rss, { status: 200 });
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
    const deps = testDeps({ fetch: fetchFn, model: mockModel('no') });
    const acts = createActivities(deps);
    await acts.listSources();

    // Hacker News wins the insert race: the row is HN-owned.
    const hn = await acts.fetchFeed({ sourceId: 'hackernews' });
    expect(hn.inserted).toBe(1);
    const hnRow = deps.db.select().from(schema.articles).all()[0];
    expect(hnRow).toMatchObject({ sourceId: 'hackernews', title: 'Shared story, HN edition' });

    // The first-party feed arrives second and takes the row over (the
    // takeover counts as one change, like an insert); a repeat fetch of the
    // same feed is a no-op again, because the row is first-party-owned now.
    const rssFirst = await acts.fetchFeed({ sourceId: 'openai' });
    expect(rssFirst).toMatchObject({ itemsRecent: 1, inserted: 1 });
    const rssAgain = await acts.fetchFeed({ sourceId: 'openai' });
    expect(rssAgain.inserted).toBe(0);
    const row = deps.db.select().from(schema.articles).all()[0];
    expect(row).toMatchObject({ sourceId: 'openai', title: 'Shared story, first-party edition' });

    // A 'no' verdict recorded against the URL removes nothing…
    const env = new MockActivityEnvironment();
    const result = await env.run(acts.checkHackerNewsArticle, { articleId: row?.id ?? -1 });
    expect(result).toEqual({ articleId: row?.id, verdict: 'no', isAi: false });
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(1);

    // …and the first-party article remains clusterable despite the verdict.
    const storyIds = await acts.clusterStories({ editionDate: '2026-11-22' });
    expect(storyIds).toHaveLength(1);
    const links = deps.db.select().from(schema.storyArticles).all();
    expect(links.map((l) => l.articleId)).toEqual([row?.id]);
  });

  test('a rejected HN item still on the top list is checked exactly once across repeated fetches', async () => {
    let relevanceCalls = 0;
    const no = mockModel('no');
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        if (JSON.stringify(options.prompt).includes('relevance filter')) relevanceCalls++;
        return no.doStream(options);
      },
    });
    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/topstories.json')) return Response.json([501]);
      if (url.endsWith('/item/501.json')) {
        return Response.json({
          id: 501,
          type: 'story',
          title: 'A new hiking trail opens in Vermont',
          url: 'https://example.com/vermont-hiking-trail',
          text: 'A trail for hikers.',
          time: 1795341600,
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
    const deps = testDeps({ fetch: fetchFn, model });
    const acts = createActivities(deps);
    await acts.listSources();
    const env = new MockActivityEnvironment();

    // Two fetch + candidate-list + check cycles, the item on the top list
    // both times: the recorded verdict keeps the second cycle from ever
    // reaching the model.
    for (let cycle = 0; cycle < 2; cycle++) {
      await acts.fetchFeed({ sourceId: 'hackernews' });
      const ids = await acts.listHackerNewsArticleIds();
      for (const articleId of ids) await env.run(acts.checkHackerNewsArticle, { articleId });
    }

    expect(relevanceCalls).toBe(1);
    const filterCalls = deps.db
      .select()
      .from(schema.llmCalls)
      .all()
      .filter((c) => c.purpose === 'hn-filter');
    expect(filterCalls).toHaveLength(1);
    // The article and its verdict both survive (nothing was deleted).
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(1);
    expect(deps.db.select().from(schema.hnVerdicts).all()).toMatchObject([
      { canonicalUrl: 'https://example.com/vermont-hiking-trail', verdict: 'no' },
    ]);
  });

  test("clusterStories admits an HN article only on a 'yes' verdict; first-party articles are never gated", async () => {
    const yes = mockModel('yes');
    const no = mockModel('no');
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        if (prompt.includes('relevance filter')) {
          return prompt.includes('hiking') ? no.doStream(options) : yes.doStream(options);
        }
        return yes.doStream(options);
      },
    });
    const deps = testDeps({ model });
    const acts = createActivities(deps);
    await acts.listSources();
    const yesId = seedCandidate(deps, 'OpenAI releases a new AI model');
    const noId = seedCandidate(deps, 'A new hiking trail opens in Vermont');
    const uncheckedId = seedCandidate(deps, 'Quantum startup raises a seed round');
    const firstParty = deps.db
      .insert(schema.articles)
      .values({
        sourceId: 'openai',
        canonicalUrl: 'https://example.com/first-party-with-a-no-verdict',
        title: 'First-party story whose URL carries a no verdict',
        excerpt: 'An excerpt.',
        publishedAt: NOW.toISOString(),
        firstSeenAt: NOW.toISOString(),
      })
      .returning({ id: schema.articles.id })
      .get();
    // The state the collision used to make dangerous: a 'no' verdict exists
    // for a URL a first-party article owns.
    deps.db
      .insert(schema.hnVerdicts)
      .values({ canonicalUrl: 'https://example.com/first-party-with-a-no-verdict', verdict: 'no' })
      .run();

    const env = new MockActivityEnvironment();
    await env.run(acts.checkHackerNewsArticle, { articleId: yesId });
    await env.run(acts.checkHackerNewsArticle, { articleId: noId });
    // uncheckedId is deliberately never checked.

    await acts.clusterStories({ editionDate: '2026-11-22' });
    const linked = deps.db
      .select()
      .from(schema.storyArticles)
      .all()
      .map((l) => l.articleId)
      .sort();
    expect(linked).toEqual([yesId, firstParty.id].sort());
    expect(linked).not.toContain(noId);
    expect(linked).not.toContain(uncheckedId);
    // Exclusion is not deletion: all four article rows still exist.
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(4);
  });
});

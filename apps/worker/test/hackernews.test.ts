import { readFileSync } from 'node:fs';
import { parseAiRelevance } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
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
  test("a clear 'yes' keeps the article and records an hn-filter call", async () => {
    const deps = testDeps({ model: mockModel('yes') });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = seedCandidate(deps, 'OpenAI releases a new AI model');
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId });
    expect(result).toEqual({ articleId, verdict: 'yes', isAi: true });
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(1);
    const calls = deps.db.select().from(schema.llmCalls).all();
    expect(calls).toMatchObject([{ purpose: 'hn-filter', ok: true, storyId: null }]);
  });

  test("a clear 'no' deletes the article, so it can never be clustered", async () => {
    const deps = testDeps({ model: mockModel('no') });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = seedCandidate(deps, 'A new hiking trail opens in Vermont');
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId });
    expect(result).toEqual({ articleId, verdict: 'no', isAi: false });
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(0);
  });

  test('an ambiguous answer is treated as not AI (fail closed) and still recorded', async () => {
    const deps = testDeps({ model: mockModel('It might be, in part.') });
    const acts = createActivities(deps);
    await acts.listSources();
    const articleId = seedCandidate(deps, 'A database release with an AI sidebar');
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId });
    expect(result).toEqual({ articleId, verdict: 'ambiguous', isAi: false });
    expect(deps.db.select().from(schema.articles).all()).toHaveLength(0);
    expect(deps.db.select().from(schema.llmCalls).all()).toMatchObject([{ purpose: 'hn-filter', ok: true }]);
  });

  test('a missing article is a no-op no (a retry after a delete must not fail)', async () => {
    const deps = testDeps({ model: mockModel('yes') });
    const acts = createActivities(deps);
    await acts.listSources();
    const result = await new MockActivityEnvironment().run(acts.checkHackerNewsArticle, { articleId: 9999 });
    expect(result).toEqual({ articleId: 9999, verdict: 'no', isAi: false });
    expect(deps.db.select().from(schema.llmCalls).all()).toHaveLength(0);
  });
});

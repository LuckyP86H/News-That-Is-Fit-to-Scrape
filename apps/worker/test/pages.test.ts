import { readFileSync } from 'node:fs';
import { schema } from '@newsroom/core/db';
import { eq } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import {
  checkedLookup,
  extractExcerpt,
  extractInWorker,
  fetchPageExcerpt,
  isSpecialAddress,
  PAGE_EXCERPT_CHARS,
  PAGE_MAX_BYTES,
  refuseUrl,
  THIN_EXCERPT_CHARS,
} from '../src/activities/pages.ts';
import { testDeps } from './helpers.ts';

const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });

/** A fetch that answers from a URL → Response factory map and records every call. */
function routedFetch(routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, init });
    const route = routes[url];
    return route ? route(init) : new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

describe('extractExcerpt', () => {
  test('extracts the article body, without navigation, scripts or footer, capped at 600 chars', () => {
    const r = extractExcerpt(page('article'), 'https://news.example.com/a');
    expect(r.outcome).toBe('enriched');
    if (r.outcome !== 'enriched') return;
    expect(r.excerpt).toMatch(/^.*An AI research lab released a compact language model/);
    expect(r.excerpt).not.toMatch(/window\.analytics|All rights reserved|Another story/);
    expect(r.excerpt.length).toBeLessThanOrEqual(PAGE_EXCERPT_CHARS);
    expect(r.excerpt).not.toMatch(/\s{2,}/);
  });

  test('content after </html> is still found (browsers move it into the body)', () => {
    const r = extractExcerpt(page('after-html'), 'https://blog.example/fork');
    expect(r.outcome).toBe('enriched');
    if (r.outcome === 'enriched') expect(r.excerpt).toContain('hardware-specific inference engines');
  });

  test('hidden elements and broken-tag text are not part of the excerpt', () => {
    const r = extractExcerpt(
      page('zh-article').replace(
        '<article>',
        '<article><div style="width: 0; height: 0; overflow: hidden;">< img id="wx_img" src="https://a.example/logo.png" width="400"></div>',
      ),
      'https://qbitai.example/x',
    );
    expect(r.outcome).toBe('enriched');
    if (r.outcome === 'enriched') {
      expect(r.excerpt).not.toMatch(/wx_img|<\s*img/);
      expect(r.excerpt).toContain('多模态模型');
    }
  });

  test('strips the qbitai date/source line and dateline, keeping the body', () => {
    const r = extractExcerpt(
      page('zh-article').replace(
        '<h1>某实验室发布新模型</h1>',
        '<h1>某实验室发布新模型</h1><p>2026-11-27 15:39:18 来源：量子位</p><p>推理成本下降一半</p><p>文婷 发自 凹非寺 量子位 | 公众号 QbitAI</p>',
      ),
      'https://www.qbitai.com/2026/11/1.html',
    );
    expect(r.outcome).toBe('enriched');
    if (r.outcome === 'enriched') {
      expect(r.excerpt).not.toMatch(/来源：量子位|发自 凹非寺|QbitAI|15:39:18/);
      expect(r.excerpt).toContain('多模态模型');
    }
  });

  test('keeps Chinese text intact', () => {
    const r = extractExcerpt(page('zh-article'), 'https://qbitai.example/x');
    expect(r.outcome).toBe('enriched');
    if (r.outcome === 'enriched') expect(r.excerpt).toContain('多模态模型');
  });

  test('a page marked isAccessibleForFree: false is a paywall, even with a visible lede', () => {
    expect(extractExcerpt(page('paywall'), 'https://news.example.com/p').outcome).toBe('paywall');
  });

  test('a short subscription prompt is a paywall', () => {
    expect(extractExcerpt(page('subscribe-wall'), 'https://news.example.com/s').outcome).toBe('paywall');
  });

  test('a JavaScript shell has no usable text', () => {
    expect(extractExcerpt(page('js-shell'), 'https://app.example.com/').outcome).toBe('no-text');
  });

  test('garbage input is no-text, not an exception', () => {
    expect(extractExcerpt('\u0000\u0001 not html at all', 'https://a.example/').outcome).toBe('no-text');
  });
});

describe('refuseUrl', () => {
  test.each([
    ['http://localhost:8233/', 'blocked-address'],
    ['http://127.0.0.1/', 'blocked-address'],
    ['http://192.168.1.10/admin', 'blocked-address'],
    ['http://10.0.0.1/', 'blocked-address'],
    ['http://[::1]/', 'blocked-address'],
    ['file:///etc/passwd', 'blocked-address'],
    ['https://x.com/someone/status/1', 'unsupported-host'],
    ['https://twitter.com/someone/status/1', 'unsupported-host'],
    ['https://example.com/post', null],
  ])('%s → %s', (url, expected) => {
    expect(refuseUrl(url)).toBe(expected);
  });
});

describe('address checks (PR #31 review, S2)', () => {
  test.each([
    'fe80::1',
    'fea0::1',
    'febf::1',
    'fec0::1',
    '::7f00:1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::1',
    '::ffff:127.0.0.1',
    'fd12::1',
    'ff02::1',
    '198.18.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '192.0.0.8',
    '100.64.0.1',
    'not-an-address',
  ])('%s is special', (a) => {
    expect(isSpecialAddress(a)).toBe(true);
  });

  test.each(['93.184.215.14', '1.1.1.1', '2606:4700:4700::1111'])('%s is public', (a) => {
    expect(isSpecialAddress(a)).toBe(false);
  });

  test.each([
    ['http://[fea0::1]/', 'blocked-address'],
    ['http://[::7f00:1]/', 'blocked-address'],
    ['http://localhost./', 'blocked-address'],
    ['https://x.com./a/status/1', 'unsupported-host'],
    ['http://2130706433/', 'blocked-address'], // 127.0.0.1 as one integer
  ])('refuseUrl(%s) → %s', (url, expected) => {
    expect(refuseUrl(url)).toBe(expected);
  });

  test('a lookup that fails or answers nothing fails closed, with no request', async () => {
    const { fn, calls } = routedFetch({ 'https://news.example.com/a': () => html(page('article')) });
    const throwing = async () => {
      throw new Error('SERVFAIL');
    };
    expect(await fetchPageExcerpt(fn, 'https://news.example.com/a', 1000, throwing)).toEqual({
      outcome: 'blocked-address',
    });
    expect(await fetchPageExcerpt(fn, 'https://news.example.com/a', 1000, async () => [])).toEqual({
      outcome: 'blocked-address',
    });
    expect(calls).toHaveLength(0);
  });

  test('a link-local answer outside fe80:: is refused', async () => {
    const { fn, calls } = routedFetch({ 'https://news.example.com/a': () => html(page('article')) });
    expect(await fetchPageExcerpt(fn, 'https://news.example.com/a', 1000, async () => ['fea0::1'])).toEqual({
      outcome: 'blocked-address',
    });
    expect(calls).toHaveLength(0);
  });

  test('checkedLookup (the pinned connection lookup) passes only all-public answers, and fails closed', async () => {
    const run = (answer: () => Promise<string[]>, all: boolean) =>
      new Promise<{ err: NodeJS.ErrnoException | null; address: unknown }>((resolve) => {
        checkedLookup(answer)('h.example', { all }, (err, address) => resolve({ err, address }));
      });
    expect(await run(async () => ['93.184.215.14'], true)).toEqual({
      err: null,
      address: [{ address: '93.184.215.14', family: 4 }],
    });
    expect((await run(async () => ['93.184.215.14'], false)).address).toBe('93.184.215.14');
    expect((await run(async () => ['93.184.215.14', '10.0.0.1'], true)).err?.code).toBe('EADDRBLOCKED');
    expect((await run(async () => [], true)).err?.code).toBe('EADDRBLOCKED');
    expect((await run(async () => Promise.reject(new Error('SERVFAIL')), true)).err?.message).toBe('SERVFAIL');
  });
});

describe('one page deadline (PR #31 review, S1 and S3)', () => {
  test('a never-resolving lookup ends in a timeout at the deadline', async () => {
    const { fn, calls } = routedFetch({});
    const t = Date.now();
    const hang = () => new Promise<string[]>(() => {});
    expect(await fetchPageExcerpt(fn, 'https://news.example.com/a', 50, hang)).toEqual({ outcome: 'timeout' });
    expect(Date.now() - t).toBeLessThan(1000);
    expect(calls).toHaveLength(0);
  });

  test('a deeply nested page is cut off at the deadline without blocking the event loop', async () => {
    const depth = 3000;
    const nested = `<!doctype html><html lang="en"><body>${'<div>'.repeat(depth)}<p>${'word '.repeat(60)}</p>${'</div>'.repeat(depth)}</body></html>`;
    const { fn } = routedFetch({ 'https://deep.example.com/': () => html(nested) });
    let ticks = 0;
    const timer = setInterval(() => ticks++, 20);
    const t = Date.now();
    const r = await fetchPageExcerpt(fn, 'https://deep.example.com/', 1500);
    clearInterval(timer);
    expect(r).toEqual({ outcome: 'timeout' });
    expect(Date.now() - t).toBeLessThan(4000);
    expect(ticks).toBeGreaterThan(20); // the main thread kept running throughout
  }, 10_000);

  test('extractInWorker returns the same result as the inline extractor', async () => {
    const signal = AbortSignal.timeout(10_000);
    expect(await extractInWorker(page('article'), 'https://news.example.com/a', signal)).toEqual(
      extractExcerpt(page('article'), 'https://news.example.com/a'),
    );
  });
});

describe('fetchPageExcerpt', () => {
  test('success: sends a generic User-Agent, no cookies, and returns the excerpt', async () => {
    const { fn, calls } = routedFetch({ 'https://news.example.com/a': () => html(page('article')) });
    const r = await fetchPageExcerpt(fn, 'https://news.example.com/a');
    expect(r.outcome).toBe('enriched');
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers['User-Agent']).toMatch(/newsroom-feed-reader/);
    expect(headers.Cookie).toBeUndefined();
    expect(calls[0]?.init?.redirect).toBe('manual');
  });

  test('timeout: a page that never answers is a timeout outcome, not a thrown error', async () => {
    const hang = (init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const { fn } = routedFetch({ 'https://slow.example.com/': hang });
    expect(await fetchPageExcerpt(fn, 'https://slow.example.com/', 50)).toEqual({ outcome: 'timeout' });
  });

  test('timeout while the body streams is also a timeout', async () => {
    const stalled = (init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('<!doctype html><html><body><p>'));
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/html' } });
    };
    const { fn } = routedFetch({ 'https://drip.example.com/': stalled });
    expect(await fetchPageExcerpt(fn, 'https://drip.example.com/', 50)).toEqual({ outcome: 'timeout' });
  });

  test.each([
    ['application/pdf', '%PDF-1.7 binary'],
    ['application/json', '{"text":"a tweet"}'],
    ['image/png', 'PNG'],
  ])('non-HTML (%s) is skipped', async (contentType, body) => {
    const { fn } = routedFetch({
      'https://files.example.com/f': () => new Response(body, { headers: { 'content-type': contentType } }),
    });
    expect(await fetchPageExcerpt(fn, 'https://files.example.com/f')).toEqual({ outcome: 'not-html' });
  });

  test('no Content-Type: HTML is sniffed, anything else is not-html', async () => {
    const { fn } = routedFetch({
      'https://a.example.com/html': () => new Response(new TextEncoder().encode(page('article'))),
      'https://a.example.com/bin': () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
    });
    expect((await fetchPageExcerpt(fn, 'https://a.example.com/html')).outcome).toBe('enriched');
    expect(await fetchPageExcerpt(fn, 'https://a.example.com/bin')).toEqual({ outcome: 'not-html' });
  });

  test('paywall pages and 401/402 answers are paywall outcomes', async () => {
    const { fn } = routedFetch({
      'https://news.example.com/p': () => html(page('paywall')),
      'https://news.example.com/402': () => html('pay', 402),
    });
    expect(await fetchPageExcerpt(fn, 'https://news.example.com/p')).toEqual({ outcome: 'paywall' });
    expect(await fetchPageExcerpt(fn, 'https://news.example.com/402')).toEqual({ outcome: 'paywall' });
  });

  test('x.com is skipped without a request', async () => {
    const { fn, calls } = routedFetch({});
    expect(await fetchPageExcerpt(fn, 'https://x.com/a/status/1')).toEqual({ outcome: 'unsupported-host' });
    expect(calls).toHaveLength(0);
  });

  test('redirects are followed, but never to a private address', async () => {
    const { fn, calls } = routedFetch({
      'https://short.example/a': () => new Response(null, { status: 301, headers: { location: '/b' } }),
      'https://short.example/b': () => html(page('article')),
      'https://evil.example/r': () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }),
    });
    expect((await fetchPageExcerpt(fn, 'https://short.example/a')).outcome).toBe('enriched');
    expect(calls.map((c) => c.url)).toEqual(['https://short.example/a', 'https://short.example/b']);
    expect(await fetchPageExcerpt(fn, 'https://evil.example/r')).toEqual({ outcome: 'blocked-address' });
  });

  test('404 is an http-error outcome; 429 and 503 throw so Temporal retries', async () => {
    const { fn } = routedFetch({
      'https://a.example.com/429': () => html('slow down', 429),
      'https://a.example.com/503': () => html('down', 503),
    });
    expect(await fetchPageExcerpt(fn, 'https://a.example.com/missing')).toEqual({ outcome: 'http-error' });
    await expect(fetchPageExcerpt(fn, 'https://a.example.com/429')).rejects.toThrow(/HTTP 429/);
    await expect(fetchPageExcerpt(fn, 'https://a.example.com/503')).rejects.toThrow(/HTTP 503/);
  });

  test('a public host name that resolves to a private address is refused before any request', async () => {
    const { fn, calls } = routedFetch({ 'https://intranet.example.com/': () => html(page('article')) });
    const lookup = async (host: string) => (host === 'intranet.example.com' ? ['192.168.1.20'] : ['93.184.215.14']);
    expect(await fetchPageExcerpt(fn, 'https://intranet.example.com/', 1000, lookup)).toEqual({
      outcome: 'blocked-address',
    });
    expect(calls).toHaveLength(0);
    const ok = routedFetch({ 'https://news.example.com/a': () => html(page('article')) });
    expect((await fetchPageExcerpt(ok.fn, 'https://news.example.com/a', 1000, lookup)).outcome).toBe('enriched');
  });

  test('a redirect to a host that resolves privately is refused', async () => {
    const { fn, calls } = routedFetch({
      'https://short.example/a': () =>
        new Response(null, { status: 302, headers: { location: 'https://internal.example/' } }),
    });
    const lookup = async (host: string) => (host === 'internal.example' ? ['10.0.0.5'] : ['93.184.215.14']);
    expect(await fetchPageExcerpt(fn, 'https://short.example/a', 1000, lookup)).toEqual({
      outcome: 'blocked-address',
    });
    expect(calls.map((c) => c.url)).toEqual(['https://short.example/a']);
  });

  test('a network error is an outcome', async () => {
    const fn = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await fetchPageExcerpt(fn, 'https://down.example.com/')).toEqual({ outcome: 'network-error' });
  });

  test('a huge page is read only up to the byte cap', async () => {
    let pulled = 0;
    const chunk = new TextEncoder().encode(`<p>${'filler text '.repeat(8000)}</p>`);
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new TextEncoder().encode(page('article').replace('</article>', '')));
          },
          pull(c) {
            pulled += chunk.byteLength;
            c.enqueue(chunk);
          },
        }),
        { headers: { 'content-type': 'text/html' } },
      );
    const { fn } = routedFetch({ 'https://big.example.com/': endless });
    const r = await fetchPageExcerpt(fn, 'https://big.example.com/');
    expect(r.outcome).toBe('enriched');
    expect(pulled).toBeLessThan(PAGE_MAX_BYTES + 2 * chunk.byteLength);
  });
});

describe('page activities', () => {
  function seed(excerpt: string, url = 'https://news.example.com/a') {
    const deps = testDeps({ fetch: routedFetch({ 'https://news.example.com/a': () => html(page('article')) }).fn });
    const { db } = deps;
    db.insert(schema.sources)
      .values({ id: 'hackernews', name: 'Hacker News', feedUrl: 'https://hn.example/', language: 'en' })
      .run();
    const articleId = db
      .insert(schema.articles)
      .values({ sourceId: 'hackernews', canonicalUrl: url, title: 'Lab ships a smaller model', excerpt })
      .returning({ id: schema.articles.id })
      .get().id;
    const storyId = db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-27', headline: 'h' })
      .returning({ id: schema.stories.id })
      .get().id;
    db.insert(schema.storyArticles).values({ storyId, articleId }).run();
    return { deps, articleId, storyId };
  }

  test('lists thin-excerpt articles of the given stories only', async () => {
    const thin = seed('');
    const acts = createActivities(thin.deps);
    expect(await acts.listThinExcerptArticleIds({ storyIds: [thin.storyId] })).toEqual([thin.articleId]);
    expect(await acts.listThinExcerptArticleIds({ storyIds: [] })).toEqual([]);
    const full = seed('x'.repeat(THIN_EXCERPT_CHARS));
    expect(await createActivities(full.deps).listThinExcerptArticleIds({ storyIds: [full.storyId] })).toEqual([]);
  });

  test('stores the capped excerpt; a second run fetches nothing', async () => {
    const { deps, articleId } = seed('');
    const acts = createActivities(deps);
    const first = await acts.enrichArticleExcerpt({ articleId });
    expect(first.outcome).toBe('enriched');
    const row = deps.db.select().from(schema.articles).where(eq(schema.articles.id, articleId)).get();
    expect(row?.excerpt).toContain('compact language model');
    expect(row?.excerpt.length).toBe(first.chars);
    expect(row?.excerpt.length).toBeLessThanOrEqual(PAGE_EXCERPT_CHARS);
    expect((await acts.enrichArticleExcerpt({ articleId })).outcome).toBe('not-thin');
  });

  test('an unknown article id fails non-retryably (ArticleNotFound)', async () => {
    const { deps } = seed('');
    await expect(createActivities(deps).enrichArticleExcerpt({ articleId: 9999 })).rejects.toMatchObject({
      type: 'ArticleNotFound',
      nonRetryable: true,
    });
  });

  test('a failed fetch leaves the feed excerpt untouched', async () => {
    const { deps, articleId } = seed('short', 'https://news.example.com/gone');
    const r = await createActivities(deps).enrichArticleExcerpt({ articleId });
    expect(r).toEqual({ articleId, outcome: 'http-error', chars: 0 });
    expect(deps.db.select().from(schema.articles).where(eq(schema.articles.id, articleId)).get()?.excerpt).toBe(
      'short',
    );
  });
});

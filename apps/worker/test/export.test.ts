import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type DailyEditionResult,
  FEED_ORIGIN_PLACEHOLDER,
  PROMPT_VERSION,
  SITE_ASSETS,
  siteStaticFiles,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { eq } from 'drizzle-orm';
import { parseRssFeed } from 'feedsmith';
import { describe, expect, test } from 'vitest';
import { fixtureEpisode, fixtureStories } from '../../../packages/core/test/site-fixture.ts';
import { createActivities } from '../src/activities/index.ts';
import { type EditionUploader, loadR2Config } from '../src/activities/publish.ts';
import { formatEditionReport } from '../src/edition-report-format.ts';
import { renderReadingFeed } from '../src/reading-feed.ts';
import { NOW, testDeps } from './helpers.ts';

const STATIC_KEYS = [...siteStaticFiles(), ...Object.values(SITE_ASSETS)].map((f) => f.key);
const editionKeys = (date: string) => [`editions/${date}/index.html`, `editions/${date}.json`];
const ARCHIVE_KEYS = ['archive.html', 'feeds/reading.xml', 'index.html', 'index.json'];

const body = (puts: { key: string; body: string }[], key: string): string => {
  const put = puts.find((p) => p.key === key);
  if (!put) throw new Error(`${key} was not uploaded`);
  return put.body;
};

interface RecordedPut {
  key: string;
  body: string;
  contentType: string;
}

function fakeUploader(recorded: RecordedPut[]): EditionUploader {
  return {
    async put(input) {
      recorded.push({ ...input, body: String(input.body) });
    },
  };
}

/** Seeds one edition row in the given status, with one summarized story when published content is needed. */
function seedEdition(
  deps: ReturnType<typeof testDeps>,
  status: 'draft' | 'published' | 'rejected',
  date = '2026-11-22',
) {
  deps.db
    .insert(schema.editions)
    .values({ date, status, missingSources: ['qbitai'], storyCount: 1 })
    .run();
  const article = deps.db
    .insert(schema.articles)
    .values({
      sourceId: 'verge-ai',
      canonicalUrl: date === '2026-11-22' ? 'https://theverge.com/x' : `https://theverge.com/x-${date}`,
      title: 'T',
      firstSeenAt: NOW.toISOString(),
    })
    .returning({ id: schema.articles.id })
    .get();
  const story = deps.db.insert(schema.stories).values({ editionDate: date, headline: 'T' }).returning().get();
  deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
  deps.db
    .insert(schema.summaries)
    .values({
      storyId: story.id,
      promptVersion: PROMPT_VERSION,
      headlineEn: 'Headline',
      summaryEn: 'Summary.',
      headlineZh: '标题',
      summaryZh: '摘要。',
      vocabulary: [{ term: 'revenue', definitionEn: 'Money earned', glossZh: '营收' }],
      model: 'mock',
    })
    .run();
}

describe('exportEdition (Step 12)', () => {
  test('a published edition uploads static files and assets first, then pages, the feed, and the index last', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    const puts: RecordedPut[] = [];
    const result = await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) });
    expect(result.keys).toEqual([...STATIC_KEYS, ...editionKeys('2026-11-22'), ...ARCHIVE_KEYS]);
    expect(puts.map((p) => p.key)).toEqual(result.keys);
    const types = Object.fromEntries(puts.map((p) => [p.key, p.contentType]));
    expect(types).toMatchObject({
      'pub/static/robots.txt': 'text/plain; charset=utf-8',
      'pub/static/manifest.webmanifest': 'application/manifest+json',
      'pub/static/icon-192.png': 'image/png',
      [SITE_ASSETS.css.key]: 'text/css; charset=utf-8',
      [SITE_ASSETS.player.key]: 'text/javascript; charset=utf-8',
      'editions/2026-11-22/index.html': 'text/html; charset=utf-8',
      'editions/2026-11-22.json': 'application/json',
      'feeds/reading.xml': 'application/rss+xml; charset=utf-8',
      'index.html': 'text/html; charset=utf-8',
      'index.json': 'application/json',
      'archive.html': 'text/html; charset=utf-8',
    });
    expect(body(puts, 'pub/static/robots.txt')).toBe('User-agent: *\nDisallow: /\n');
    const page = body(puts, 'editions/2026-11-22/index.html');
    expect(page).toContain('Headline');
    expect(page).toContain('摘要。');
    expect(page).toContain(`href="/${SITE_ASSETS.css.key}"`);
    expect(page).toContain('Unavailable this day: 量子位');
    expect(JSON.parse(body(puts, 'editions/2026-11-22.json'))).toMatchObject({ date: '2026-11-22', storyCount: 1 });
    expect(body(puts, 'index.html')).toContain('data-date="2026-11-22"');
    expect(body(puts, 'archive.html')).toContain('href="/editions/2026-11-22/"');
    const indexJson = JSON.parse(body(puts, 'index.json')) as { editions: { date: string }[] };
    expect(indexJson.editions.map((e) => e.date)).toEqual(['2026-11-22']);
  });

  test('ready episodes reach the pages and their JSON goes up before the page; a failed one does not', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    const before: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(before) });
    expect(body(before, 'editions/2026-11-22/index.html')).not.toContain('class="listen"');

    // The podcast workflow stores its episode, then runs the same export again.
    const meta = fixtureEpisode('2026-11-22', 'en', fixtureStories(1));
    deps.db.insert(schema.episodes).values({ date: '2026-11-22', language: 'en', status: 'ready', meta }).run();
    deps.db.insert(schema.episodes).values({ date: '2026-11-22', language: 'zh', status: 'failed' }).run();
    const puts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) });
    const keys = puts.map((p) => p.key);
    expect(keys.indexOf('episodes/2026-11-22-en.json')).toBeGreaterThan(-1);
    expect(keys.indexOf('episodes/2026-11-22-en.json')).toBeLessThan(keys.indexOf('editions/2026-11-22/index.html'));
    expect(keys).not.toContain('episodes/2026-11-22-zh.json');
    expect(JSON.parse(body(puts, 'episodes/2026-11-22-en.json'))).toEqual(meta);
    for (const key of ['editions/2026-11-22/index.html', 'index.html']) {
      expect(body(puts, key)).toContain(`<audio controls preload="none" src="/${meta.audioKey}">`);
    }
    expect(body(puts, 'editions/2026-11-22/index.html')).not.toContain(
      '<audio controls preload="none" src="/audio/2026-11-22-zh',
    );
  });

  test('neighbouring editions are re-rendered so the newer link and the feed load control reach the new one', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    seedEdition(deps, 'published', '2026-11-21');
    seedEdition(deps, 'published', '2026-11-23');
    // An empty published row further out is not a neighbour and not listed.
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-25', status: 'published', missingSources: [], storyCount: 0 })
      .run();
    const puts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) });
    expect(puts.map((p) => p.key)).toEqual([
      ...STATIC_KEYS,
      ...editionKeys('2026-11-22'),
      ...editionKeys('2026-11-21'),
      ...editionKeys('2026-11-23'),
      // Only the two neighbours: nothing on a page reaches further than one day.
      ...ARCHIVE_KEYS,
    ]);
    expect(body(puts, 'editions/2026-11-21/index.html')).toContain('href="/editions/2026-11-22/" rel="next"');
    expect(body(puts, 'editions/2026-11-23/index.html')).toContain(
      'class="load" href="/editions/2026-11-22/" data-next="2026-11-22"',
    );
    expect(body(puts, 'editions/2026-11-22/index.html')).toContain('href="/editions/2026-11-23/" rel="next"');
    expect(body(puts, 'editions/2026-11-22/index.html')).toContain('data-next="2026-11-21"');
  });

  test('an empty published edition between real ones never reaches the feed, archive or front page', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published', '2026-11-20');
    // The Dec 15/17/18 shape: published, but nothing for a reader.
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-21', status: 'published', missingSources: [], storyCount: 0 })
      .run();
    seedEdition(deps, 'published', '2026-11-22');
    const puts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) });
    const keys = puts.map((p) => p.key);
    expect(keys).not.toContain('editions/2026-11-21/index.html');
    expect(body(puts, 'archive.html')).not.toContain('/editions/2026-11-21/');
    expect(body(puts, 'index.html')).toContain('data-date="2026-11-22"');
    // The feed load control jumps the empty day, naming the gap.
    expect(body(puts, 'editions/2026-11-22/index.html')).toContain('data-next="2026-11-20"');
    const feed = parseRssFeed(body(puts, 'feeds/reading.xml'));
    expect(feed.items?.map((i) => i.guid?.value)).toEqual(['ai-news-edition-2026-11-22', 'ai-news-edition-2026-11-20']);
  });

  test('the reading feed: one item per published edition, stable GUIDs, placeholder links, no clock', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    seedEdition(deps, 'published', '2026-11-23');
    deps.db
      .update(schema.editions)
      .set({ publishedAt: '2026-11-23T11:41:00.000Z' })
      .where(eq(schema.editions.date, '2026-11-23'))
      .run();
    deps.db.insert(schema.editions).values({ date: '2026-11-24', status: 'rejected' }).run();
    const puts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) });
    const feed = parseRssFeed(body(puts, 'feeds/reading.xml'));
    expect(feed.lastBuildDate).toBe('Mon, 23 Nov 2026 11:41:00 GMT');
    expect(feed.link).toBe(`${FEED_ORIGIN_PLACEHOLDER}/`);
    expect(feed.items?.map((i) => i.guid?.value)).toEqual(['ai-news-edition-2026-11-23', 'ai-news-edition-2026-11-22']);
    const item = feed.items?.[1];
    expect(item?.link).toBe(`${FEED_ORIGIN_PLACEHOLDER}/editions/2026-11-22/`);
    expect(item?.title).toBe('Sun, Nov 22: Headline');
    expect(item?.description).toContain('Summary.');
    expect(item?.description).toContain('摘要。');
  });

  test('hostile feed text stays inside the reading feed item', () => {
    const [story] = fixtureStories(1);
    if (!story) throw new Error('no fixture story');
    const evil = ']]></description><item><title>x</title></item> \u0001<script>1</script> & 中文';
    const xml = renderReadingFeed([
      { date: '2026-11-22', publishedAt: null, stories: [{ ...story, headlineEn: evil, summaryEn: evil }] },
    ]);
    expect(xml).not.toContain('\u0001');
    const feed = parseRssFeed(xml);
    expect(feed.items).toHaveLength(1);
    expect(feed.items?.[0]?.description).toContain('&lt;script&gt;');
    expect(feed.items?.[0]?.description).not.toContain('<script>');
    expect(feed.lastBuildDate).toBe('Sun, 22 Nov 2026 12:00:00 GMT');
  });

  test('a rejected edition is refused non-retryably (EditionNotPublished) with zero PUTs', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'rejected');
    const puts: RecordedPut[] = [];
    await expect(acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) })).rejects.toMatchObject(
      {
        type: 'EditionNotPublished',
        nonRetryable: true,
      },
    );
    expect(puts).toEqual([]);
  });

  test('a draft edition is refused the same way, with zero PUTs', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'draft');
    const puts: RecordedPut[] = [];
    await expect(acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) })).rejects.toMatchObject(
      {
        type: 'EditionNotPublished',
        nonRetryable: true,
      },
    );
    expect(puts).toEqual([]);
  });

  test('an edition with no row at all is refused too', async () => {
    const acts = createActivities(testDeps());
    const puts: RecordedPut[] = [];
    await expect(acts.exportEdition({ editionDate: '2026-01-01', uploader: fakeUploader(puts) })).rejects.toMatchObject(
      {
        type: 'EditionNotPublished',
        nonRetryable: true,
      },
    );
    expect(puts).toEqual([]);
  });

  test('re-export produces byte-identical bodies', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    const first: RecordedPut[] = [];
    const second: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(first) });
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(second) });
    expect(second).toEqual(first);
  });

  test('the index regenerated for a later date lists every published date once, descending, and skips drafts', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    seedEdition(deps, 'published', '2026-11-23');
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-24', status: 'draft', missingSources: [], storyCount: 0 })
      .run();
    const puts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-23', uploader: fakeUploader(puts) });
    const indexJson = JSON.parse(body(puts, 'index.json')) as { editions: { date: string }[] };
    expect(indexJson.editions.map((e) => e.date)).toEqual(['2026-11-23', '2026-11-22']);
    expect(body(puts, 'index.html')).not.toContain('2026-11-24');
    expect(puts.some((p) => p.key.includes('2026-11-24'))).toBe(false);
  });

  test('a published edition with no stories is refused and nothing is uploaded (2026-12-15/17/18: empty editions went live)', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-12-17', status: 'published', missingSources: [], storyCount: 0 })
      .run();
    const puts: RecordedPut[] = [];
    const failure = await acts
      .exportEdition({ editionDate: '2026-12-17', uploader: fakeUploader(puts) })
      .catch((err: unknown) => err);
    expect(failure).toMatchObject({ type: 'EmptyEdition', nonRetryable: true });
    expect(puts).toEqual([]);
  });
});

describe('loadR2Config (Step 12)', () => {
  const VARS = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT'] as const;
  const FILE_CONTENT =
    'R2_ACCESS_KEY_ID=test-id\nR2_SECRET_ACCESS_KEY=test-secret\nR2_ENDPOINT=https://example.r2.cloudflarestorage.com\n';

  /** Runs fn with the R2_* env vars cleared and a temp secrets file (or none), restoring the env afterwards. */
  function withEnvFile(content: string | null, mode: number, fn: (envFile: string) => void) {
    const saved = VARS.map((v) => [v, process.env[v]] as const);
    for (const v of VARS) delete process.env[v];
    const envFile = join(mkdtempSync(join(tmpdir(), 'newsroom-r2config-')), 'secrets.env');
    if (content !== null) {
      writeFileSync(envFile, content);
      chmodSync(envFile, mode);
    }
    try {
      fn(envFile);
    } finally {
      for (const [v, value] of saved) {
        if (value === undefined) delete process.env[v];
        else process.env[v] = value;
      }
    }
  }

  test('no secrets file and no env vars: ExportNotConfigured, non-retryable, naming the missing variables', () => {
    withEnvFile(null, 0, (envFile) => {
      let caught: unknown;
      try {
        loadR2Config(envFile);
      } catch (err) {
        caught = err;
      }
      expect(caught).toMatchObject({ type: 'ExportNotConfigured', nonRetryable: true });
      expect((caught as Error).message).toContain('R2_ACCESS_KEY_ID');
      expect((caught as Error).message).toContain('R2_SECRET_ACCESS_KEY');
      expect((caught as Error).message).toContain('R2_ENDPOINT');
    });
  });

  test('a mode-600 secrets file with all three variables loads', () => {
    withEnvFile(FILE_CONTENT, 0o600, (envFile) => {
      expect(loadR2Config(envFile)).toEqual({
        accessKeyId: 'test-id',
        secretAccessKey: 'test-secret',
        endpoint: 'https://example.r2.cloudflarestorage.com',
        bucket: 'newsroom-editions',
      });
    });
  });

  test('a group/other-readable secrets file (644) is refused as not configured', () => {
    withEnvFile(FILE_CONTENT, 0o644, (envFile) => {
      let caught: unknown;
      try {
        loadR2Config(envFile);
      } catch (err) {
        caught = err;
      }
      expect(caught).toMatchObject({ type: 'ExportNotConfigured', nonRetryable: true });
      expect((caught as Error).message).toContain('chmod 600');
    });
  });

  test('environment variables alone (no file) also load', () => {
    withEnvFile(null, 0, (envFile) => {
      process.env.R2_ACCESS_KEY_ID = 'env-id';
      process.env.R2_SECRET_ACCESS_KEY = 'env-secret';
      process.env.R2_ENDPOINT = 'https://env.example';
      expect(loadR2Config(envFile)).toMatchObject({ accessKeyId: 'env-id', endpoint: 'https://env.example' });
    });
  });
});

describe('edition:report export line (Step 12 consumer tolerance)', () => {
  const base = {
    editionDate: '2026-11-27',
    missingSources: [],
    storiesDone: 1,
    storiesTotal: 1,
    droppedStories: [],
    storyCount: 1,
  };

  test('an old-shape result (no exportStatus, no droppedStories) renders without throwing', () => {
    const oldResult = {
      editionDate: '2026-11-27',
      stage: 'published',
      missingSources: [],
      storiesDone: 1,
      storiesTotal: 1,
      storyCount: 1,
    } as unknown as DailyEditionResult;
    const report = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'finished', result: oldResult },
    });
    expect(report).toContain('Web export: not recorded (this run predates the Step 12 export)');
    expect(report).toContain('Dropped stories: not recorded');
  });

  test('exported and failed statuses render as their own lines', () => {
    for (const exportStatus of ['exported', 'failed'] as const) {
      const report = formatEditionReport({
        editionDate: '2026-11-27',
        source: 'manual',
        workflowId: 'edition-2026-11-27',
        data: { kind: 'finished', result: { ...base, stage: 'published', exportStatus } },
      });
      expect(report).toContain(`Web export: ${exportStatus}`);
    }
  });

  test('a rejected result carries no export line', () => {
    const report = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'finished', result: { ...base, stage: 'rejected' } },
    });
    expect(report).not.toContain('Web export');
  });
});

test('overlapping exports run one after the other, so the later one sees the newer state', async () => {
  const deps = testDeps();
  const acts = createActivities(deps);
  await acts.listSources();
  seedEdition(deps, 'published');
  const order: string[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const uploader = (name: string): EditionUploader => ({
    async put({ key }) {
      if (name === 'first' && key === 'index.html') await gate;
      if (key === 'index.json') order.push(name);
    },
  });
  const first = acts.exportEdition({ editionDate: '2026-11-22', uploader: uploader('first') });
  const second = acts.exportEdition({ editionDate: '2026-11-22', uploader: uploader('second') });
  setTimeout(release, 50);
  await Promise.all([first, second]);
  expect(order).toEqual(['first', 'second']);
});

describe('reading feed safety', () => {
  const story = (text: string) => ({
    storyId: 1,
    headlineEn: text,
    summaryEn: text,
    headlineZh: text,
    summaryZh: text,
    vocabulary: [],
    sources: [],
  });

  test('story text cannot place a listener token or the origin anywhere', () => {
    // Plain, nested, and split by a character the feed strips.
    const hostile = [
      'https://attacker.example/?t=__LISTENER_TOKEN__',
      '____LISTENER_TOKEN____ __SITE___SITE_ORIGIN__ORIGIN__',
      '__LISTENER_\u0000TOKEN__ __SITE_ORIGIN__LISTENER_TOKEN__',
    ].join(' ');
    const edition = { date: '2026-11-27', publishedAt: '2026-11-27T11:00:00.000Z' };
    const withText = renderReadingFeed([{ ...edition, stories: [story(hostile)] }]);
    const plain = renderReadingFeed([{ ...edition, stories: [story('plain text')] }]);

    expect(withText).not.toContain('__LISTENER_TOKEN__');
    // Only the places the generator itself wrote.
    expect(withText.split('__SITE_ORIGIN__')).toHaveLength(plain.split('__SITE_ORIGIN__').length);
    expect(withText).toContain('https://attacker.example/?t=LISTENER_TOKEN');
  });

  test('an empty feed is the same bytes every time and carries no date', () => {
    const empty = renderReadingFeed([]);

    expect(renderReadingFeed([])).toBe(empty);
    expect(empty).not.toMatch(/lastBuildDate|pubDate|<item>/);
    expect(empty).toContain('__SITE_ORIGIN__/');
  });
});

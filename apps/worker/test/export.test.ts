import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type DailyEditionResult,
  getPublishedStaticAssets,
  PROMPT_VERSION,
  PUBLISHED_ASSET_PATHS,
  type PublishedEpisodeMeta,
  renderPublishedEditionHtml,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { parseRssFeed } from 'feedsmith';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { buildReadingRssFeed, type EditionUploader, loadR2Config } from '../src/activities/publish.ts';
import { formatEditionReport } from '../src/edition-report-format.ts';
import { NOW, testDeps } from './helpers.ts';

interface RecordedPut {
  key: string;
  body: string;
  contentType: string;
}

function fakeUploader(recorded: RecordedPut[]): EditionUploader {
  return {
    async put(input) {
      recorded.push({
        key: input.key,
        body: typeof input.body === 'string' ? input.body : new TextDecoder().decode(input.body),
        contentType: input.contentType,
      });
    },
  };
}

function findPut(puts: RecordedPut[], key: string): RecordedPut {
  const found = puts.find((p) => p.key === key);
  if (!found) throw new Error(`Missing PUT for ${key}; uploaded keys: ${puts.map((p) => p.key).join(', ')}`);
  return found;
}

/** Seeds one edition row in the given status, with one summarized story when published content is needed. */
function seedEdition(deps: ReturnType<typeof testDeps>, status: 'draft' | 'published' | 'rejected') {
  deps.db
    .insert(schema.editions)
    .values({ date: '2026-11-22', status, missingSources: ['qbitai'], storyCount: 1 })
    .run();
  const article = deps.db
    .insert(schema.articles)
    .values({
      sourceId: 'verge-ai',
      canonicalUrl: 'https://theverge.com/x',
      title: 'T',
      firstSeenAt: NOW.toISOString(),
    })
    .returning({ id: schema.articles.id })
    .get();
  const story = deps.db.insert(schema.stories).values({ editionDate: '2026-11-22', headline: 'T' }).returning().get();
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

describe('exportEdition (Step 12 + Phase 2)', () => {
  test('a published edition uploads robots.txt first, static assets, reading.xml, edition objects, and index objects last', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    const puts: RecordedPut[] = [];
    const result = await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) });

    const staticAssets = getPublishedStaticAssets();
    expect(result.keys).toEqual([
      'pub/static/robots.txt',
      ...staticAssets.map((a) => a.key),
      'feeds/reading.xml',
      'editions/2026-11-22/index.html',
      'editions/2026-11-22.json',
      'index.html',
      'index.json',
    ]);
    expect(puts.map((p) => p.key)).toEqual(result.keys);
    expect(puts[0]?.key).toBe('pub/static/robots.txt');
    expect(puts.slice(-2).map((p) => p.key)).toEqual(['index.html', 'index.json']);

    // Verify robots.txt and static assets (manifest, SVG icons, hashed boot/app JS & CSS).
    const robots = findPut(puts, 'pub/static/robots.txt');
    expect(robots.contentType).toBe('text/plain; charset=utf-8');
    expect(robots.body).toBe('User-agent: *\nDisallow: /\n');

    expect(findPut(puts, PUBLISHED_ASSET_PATHS.manifest).contentType).toBe('application/manifest+json');
    expect(findPut(puts, PUBLISHED_ASSET_PATHS.icon192).contentType).toBe('image/svg+xml');
    expect(findPut(puts, PUBLISHED_ASSET_PATHS.icon512).contentType).toBe('image/svg+xml');
    expect(findPut(puts, PUBLISHED_ASSET_PATHS.appleTouchIcon).contentType).toBe('image/svg+xml');
    expect(findPut(puts, PUBLISHED_ASSET_PATHS.bootJs).contentType).toBe('text/javascript; charset=utf-8');
    expect(findPut(puts, PUBLISHED_ASSET_PATHS.appCss).contentType).toBe('text/css; charset=utf-8');
    expect(findPut(puts, PUBLISHED_ASSET_PATHS.appJs).contentType).toBe('text/javascript; charset=utf-8');
    expect(PUBLISHED_ASSET_PATHS.bootJs).toMatch(/^assets\/boot\.[0-9a-f]{10}\.js$/);
    expect(PUBLISHED_ASSET_PATHS.appCss).toMatch(/^assets\/app\.[0-9a-f]{10}\.css$/);
    expect(PUBLISHED_ASSET_PATHS.appJs).toMatch(/^assets\/app\.[0-9a-f]{10}\.js$/);

    const readingFeed = findPut(puts, 'feeds/reading.xml');
    expect(readingFeed.contentType).toBe('application/rss+xml; charset=utf-8');

    const editionHtml = findPut(puts, 'editions/2026-11-22/index.html');
    expect(editionHtml.contentType).toBe('text/html; charset=utf-8');
    expect(editionHtml.body).toContain('2026-11-22');
    expect(editionHtml.body).toContain('Headline');
    expect(editionHtml.body).toContain('摘要。');

    const editionJsonPut = findPut(puts, 'editions/2026-11-22.json');
    expect(editionJsonPut.contentType).toBe('application/json');
    const editionJson = JSON.parse(editionJsonPut.body) as { date: string; storyCount: number };
    expect(editionJson).toMatchObject({ date: '2026-11-22', storyCount: 1 });

    const indexHtml = findPut(puts, 'index.html');
    expect(indexHtml.contentType).toBe('text/html; charset=utf-8');
    expect(indexHtml.body).toContain('/editions/2026-11-22/');
    expect(indexHtml.body).toContain('Headline');
    expect(indexHtml.body).toContain('标题');

    const indexJsonPut = findPut(puts, 'index.json');
    expect(indexJsonPut.contentType).toBe('application/json');
    const indexJson = JSON.parse(indexJsonPut.body) as { editions: { date: string }[] };
    expect(indexJson.editions.map((e) => e.date)).toEqual(['2026-11-22']);
  });

  test('an invalid edition date is refused non-retryably (InvalidEditionDate) with zero PUTs', async () => {
    const acts = createActivities(testDeps());
    const puts: RecordedPut[] = [];
    await expect(acts.exportEdition({ editionDate: '22-11-2026', uploader: fakeUploader(puts) })).rejects.toMatchObject(
      {
        type: 'InvalidEditionDate',
        nonRetryable: true,
      },
    );
    expect(puts).toEqual([]);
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
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-23', status: 'published', missingSources: [], storyCount: 0 })
      .run();
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-24', status: 'draft', missingSources: [], storyCount: 0 })
      .run();
    const puts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-23', uploader: fakeUploader(puts) });
    const indexJson = JSON.parse(findPut(puts, 'index.json').body) as { editions: { date: string }[] };
    expect(indexJson.editions.map((e) => e.date)).toEqual(['2026-11-23', '2026-11-22']);
    expect(findPut(puts, 'index.html').body).not.toContain('2026-11-24');
  });

  test('feeds/reading.xml is valid RSS 2.0, sorted newest-first (capped at 30), with stable GUIDs and escaped HTML/URLs', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');

    // Add a newer published edition with untrusted HTML and an unsafe javascript: URL.
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-25', status: 'published', missingSources: ['<bad-src>'], storyCount: 1 })
      .run();
    const unsafeArticle = deps.db
      .insert(schema.articles)
      .values({
        sourceId: 'verge-ai',
        canonicalUrl: 'javascript:alert(1)',
        title: 'Unsafe',
        firstSeenAt: NOW.toISOString(),
      })
      .returning({ id: schema.articles.id })
      .get();
    const safeArticle = deps.db
      .insert(schema.articles)
      .values({
        sourceId: 'verge-ai',
        canonicalUrl: 'https://theverge.com/safe-story',
        title: 'Safe',
        firstSeenAt: NOW.toISOString(),
      })
      .returning({ id: schema.articles.id })
      .get();
    const story = deps.db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-25', headline: 'XSS' })
      .returning()
      .get();
    deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: unsafeArticle.id }).run();
    deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: safeArticle.id }).run();
    deps.db
      .insert(schema.summaries)
      .values({
        storyId: story.id,
        promptVersion: PROMPT_VERSION,
        headlineEn: 'Chip <script>alert("xss")</script> launch',
        summaryEn: 'Summary with <b>raw</b> & "quotes".',
        headlineZh: '芯片 <img src=x onerror=alert(1)> 发布',
        summaryZh: '摘要包含 <script> 标签。',
        vocabulary: [],
        model: 'mock',
      })
      .run();

    const puts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-25', uploader: fakeUploader(puts) });
    const xml = findPut(puts, 'feeds/reading.xml').body;
    const parsed = parseRssFeed(xml);

    expect(parsed.title).toBe('AI News · AI 新闻');
    expect(parsed.link).toBe('https://news.internal/');
    expect(parsed.language).toBe('en');
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items?.[0]).toMatchObject({
      title: 'AI News · AI 新闻 — 2026-11-25 (1 story)',
      link: 'https://news.internal/editions/2026-11-25/',
      guid: { value: 'newsroom-edition-2026-11-25', isPermaLink: false },
      pubDate: 'Wed, 25 Nov 2026 12:00:00 GMT',
    });
    expect(parsed.items?.[1]).toMatchObject({
      title: 'AI News · AI 新闻 — 2026-11-22 (1 story)',
      link: 'https://news.internal/editions/2026-11-22/',
      guid: { value: 'newsroom-edition-2026-11-22', isPermaLink: false },
      pubDate: 'Sun, 22 Nov 2026 12:00:00 GMT',
    });

    const desc = parsed.items?.[0]?.description ?? '';
    expect(desc).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(desc).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(desc).toContain('&lt;bad-src&gt;');
    expect(desc).not.toContain('<script>');
    expect(desc).not.toContain('<img');
    expect(desc).not.toContain('javascript:');
    expect(desc).toContain('<a href="https://theverge.com/safe-story">');
    expect(xml).not.toContain('javascript:');

    // Cap at latest 30 editions and deterministic output across calls.
    const thirtyFive = Array.from({ length: 35 }, (_, idx) => {
      const day = String((idx % 28) + 1).padStart(2, '0');
      const month = idx < 28 ? '10' : '11';
      return { date: `2026-${month}-${day}`, stories: [], missingSources: [] };
    });
    const cappedXmlA = buildReadingRssFeed(thirtyFive, 'https://reader.example///');
    const cappedXmlB = buildReadingRssFeed([...thirtyFive].reverse(), 'https://reader.example');
    expect(cappedXmlA).toBe(cappedXmlB);
    const cappedParsed = parseRssFeed(cappedXmlA);
    expect(cappedParsed.link).toBe('https://reader.example/');
    expect(cappedParsed.items).toHaveLength(30);
    expect(cappedParsed.items?.[0]?.guid?.value).toBe('newsroom-edition-2026-11-07');
  });

  test('prevDate and nextDate links are passed for adjacent published editions (skipping draft and rejected)', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();

    deps.db
      .insert(schema.editions)
      .values([
        { date: '2026-11-20', status: 'published', missingSources: [], storyCount: 0 },
        { date: '2026-11-21', status: 'draft', missingSources: [], storyCount: 0 },
        { date: '2026-11-22', status: 'published', missingSources: [], storyCount: 0 },
        { date: '2026-11-23', status: 'rejected', missingSources: [], storyCount: 0 },
        { date: '2026-11-25', status: 'published', missingSources: [], storyCount: 0 },
      ])
      .run();

    const middlePuts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(middlePuts) });
    const middleHtml = findPut(middlePuts, 'editions/2026-11-22/index.html').body;
    expect(middleHtml).toBe(
      renderPublishedEditionHtml({
        date: '2026-11-22',
        stories: [],
        missingSources: [],
        prevDate: '2026-11-20',
        nextDate: '2026-11-25',
      }),
    );
    expect(middleHtml).toContain('rel="prev" href="/editions/2026-11-20/"');
    expect(middleHtml).toContain('rel="next" href="/editions/2026-11-25/"');
    expect(middleHtml).not.toContain('2026-11-21');
    expect(middleHtml).not.toContain('2026-11-23');

    const firstPuts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-20', uploader: fakeUploader(firstPuts) });
    const firstHtml = findPut(firstPuts, 'editions/2026-11-20/index.html').body;
    expect(firstHtml).not.toContain('rel="prev"');
    expect(firstHtml).toContain('rel="next" href="/editions/2026-11-22/"');

    const lastPuts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-25', uploader: fakeUploader(lastPuts) });
    const lastHtml = findPut(lastPuts, 'editions/2026-11-25/index.html').body;
    expect(lastHtml).toContain('rel="prev" href="/editions/2026-11-22/"');
    expect(lastHtml).not.toContain('rel="next"');
  });

  test('EditionUploader supports Uint8Array binary bodies and exportEdition loads optional episodesDir', async () => {
    const puts: RecordedPut[] = [];
    const uploader = fakeUploader(puts);
    await uploader.put({
      key: 'audio/2026-11-22-en.mp3',
      body: new TextEncoder().encode('ID3-binary'),
      contentType: 'audio/mpeg',
    });
    expect(findPut(puts, 'audio/2026-11-22-en.mp3').body).toBe('ID3-binary');

    const episodesDir = mkdtempSync(join(tmpdir(), 'newsroom-episodes-'));
    const episodeMeta: PublishedEpisodeMeta = {
      editionDate: '2026-11-22',
      language: 'en',
      status: 'ready',
      hosts: ['Alex', 'Maya'],
      audioKey: 'audio/2026-11-22-en.mp3',
      durationSec: 420,
      chapters: [{ index: 0, title: 'Intro', startSec: 0 }],
      transcript: [{ speaker: 'Alex', kind: 'cold-open', text: 'Welcome back.', chapterIndex: 0, startSec: 0 }],
    };
    writeFileSync(join(episodesDir, '2026-11-22-en.json'), JSON.stringify(episodeMeta));

    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');

    const exportPuts: RecordedPut[] = [];
    await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(exportPuts), episodesDir });
    expect(exportPuts.slice(-2).map((p) => p.key)).toEqual(['index.html', 'index.json']);
    expect(findPut(exportPuts, 'editions/2026-11-22/index.html').body).toContain('data-episode-status="ready"');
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

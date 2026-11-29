import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DailyEditionResult, PROMPT_VERSION } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { type EditionUploader, loadR2Config } from '../src/activities/publish.ts';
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
      recorded.push({ ...input, body: String(input.body) });
    },
  };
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

describe('exportEdition (Step 12)', () => {
  test('a published edition uploads robots.txt and its 4 objects in order, index last, with content types', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seedEdition(deps, 'published');
    const puts: RecordedPut[] = [];
    const result = await acts.exportEdition({ editionDate: '2026-11-22', uploader: fakeUploader(puts) });
    expect(result.keys).toEqual([
      'pub/static/robots.txt',
      'editions/2026-11-22/index.html',
      'editions/2026-11-22.json',
      'index.html',
      'index.json',
    ]);
    expect(puts.map((p) => p.key)).toEqual(result.keys);
    expect(puts.map((p) => p.contentType)).toEqual([
      'text/plain; charset=utf-8',
      'text/html; charset=utf-8',
      'application/json',
      'text/html; charset=utf-8',
      'application/json',
    ]);
    expect(puts[0]?.body).toBe('User-agent: *\nDisallow: /\n');
    expect(puts[1]?.body).toContain('<h1>AI News · AI 新闻 — 2026-11-22</h1>');
    expect(puts[1]?.body).toContain('Headline');
    expect(puts[1]?.body).toContain('摘要。');
    const editionJson = JSON.parse(puts[2]?.body ?? '{}') as { date: string; storyCount: number };
    expect(editionJson).toMatchObject({ date: '2026-11-22', storyCount: 1 });
    expect(puts[3]?.body).toContain('/editions/2026-11-22/');
    const indexJson = JSON.parse(puts[4]?.body ?? '{}') as { editions: { date: string }[] };
    expect(indexJson.editions.map((e) => e.date)).toEqual(['2026-11-22']);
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
    const indexJson = JSON.parse(puts[4]?.body ?? '{}') as { editions: { date: string }[] };
    expect(indexJson.editions.map((e) => e.date)).toEqual(['2026-11-23', '2026-11-22']);
    expect(puts[3]?.body).not.toContain('2026-11-24');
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

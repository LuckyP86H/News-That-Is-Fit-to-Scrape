// The console's read model over the editions table (PR #16 review, item 1):
// a persisted rejection must come back out of the console's own reads —
// status 'rejected', distinct from 'draft', with its reason — not just sit
// in the database. NEWSROOM_DB is pointed at a temp file before any module
// that computes the default database path is imported, so this test never
// touches the real .data database.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROMPT_VERSION } from '@newsroom/core';
import { beforeAll, describe, expect, test } from 'vitest';

const DB_PATH = join(mkdtempSync(join(tmpdir(), 'newsroom-console-test-')), 'newsroom.db');
process.env.NEWSROOM_DB = DB_PATH;

type EditionsLib = typeof import('../lib/editions.ts');
let editions: EditionsLib;

beforeAll(async () => {
  const { openDb, schema } = await import('@newsroom/core/db');
  const writer = openDb(DB_PATH);
  writer
    .insert(schema.editions)
    .values({
      date: '2026-11-22',
      status: 'rejected',
      missingSources: [],
      storyCount: 20,
      rejectionReason: 'not today',
    })
    .run();
  writer
    .insert(schema.editions)
    .values({ date: '2026-11-21', status: 'draft', missingSources: [], storyCount: 5 })
    .run();
  writer
    .insert(schema.editions)
    .values({ date: '2026-11-23', status: 'published', missingSources: [], storyCount: 3 })
    .run();

  // Step 10: one summarized story on the rejected date (stored at 'v2'), for the story-refs read.
  const story = writer
    .insert(schema.stories)
    .values({ editionDate: '2026-11-22', headline: 'Nvidia posts record revenue' })
    .returning({ id: schema.stories.id })
    .get();
  writer
    .insert(schema.summaries)
    .values({
      storyId: story.id,
      promptVersion: 'v2',
      headlineEn: 'Nvidia posts record revenue',
      summaryEn: 'A summary.',
      headlineZh: '标题',
      summaryZh: '摘要。',
      vocabulary: [],
      model: 'mock-model',
    })
    .run();

  // P1 prompt-version cliff regression fixture on 2026-11-23:
  // 1) Legacy 'v1'-only story (must fall back rather than vanish).
  const legacyOnly = writer
    .insert(schema.stories)
    .values({ editionDate: '2026-11-23', headline: 'Legacy only' })
    .returning({ id: schema.stories.id })
    .get();
  writer
    .insert(schema.summaries)
    .values({
      storyId: legacyOnly.id,
      promptVersion: 'v1',
      headlineEn: 'Legacy v1 story',
      summaryEn: 'Summary.',
      headlineZh: '旧标题',
      summaryZh: '旧摘要。',
      vocabulary: [],
      model: 'mock-model',
      createdAt: '2026-11-23T01:00:00.000Z',
    })
    .run();

  // 2) Story with both 'v1' (newer createdAt) and PROMPT_VERSION (older createdAt): PROMPT_VERSION wins.
  const upgraded = writer
    .insert(schema.stories)
    .values({ editionDate: '2026-11-23', headline: 'Upgraded' })
    .returning({ id: schema.stories.id })
    .get();
  writer
    .insert(schema.summaries)
    .values([
      {
        storyId: upgraded.id,
        promptVersion: 'v1',
        headlineEn: 'Superseded v1 story',
        summaryEn: 'Old.',
        headlineZh: '旧',
        summaryZh: '旧。',
        vocabulary: [],
        model: 'mock-model',
        createdAt: '2026-11-24T12:00:00.000Z',
      },
      {
        storyId: upgraded.id,
        promptVersion: PROMPT_VERSION,
        headlineEn: 'Current prompt story',
        summaryEn: 'Current.',
        headlineZh: '新',
        summaryZh: '新。',
        vocabulary: [],
        model: 'mock-model',
        createdAt: '2026-11-23T02:00:00.000Z',
      },
    ])
    .run();

  // 3) Story with two older versions ('v0' and 'v1', neither PROMPT_VERSION) at same createdAt: promptVersion desc tie-break.
  const tieBreak = writer
    .insert(schema.stories)
    .values({ editionDate: '2026-11-23', headline: 'Tie break' })
    .returning({ id: schema.stories.id })
    .get();
  writer
    .insert(schema.summaries)
    .values([
      {
        storyId: tieBreak.id,
        promptVersion: 'v0',
        headlineEn: 'Older v0 story',
        summaryEn: 'v0.',
        headlineZh: '零',
        summaryZh: '零。',
        vocabulary: [],
        model: 'mock-model',
        createdAt: '2026-11-23T03:00:00.000Z',
      },
      {
        storyId: tieBreak.id,
        promptVersion: 'v1',
        headlineEn: 'Tie-winner v1 story',
        summaryEn: 'v1.',
        headlineZh: '一',
        summaryZh: '一。',
        vocabulary: [],
        model: 'mock-model',
        createdAt: '2026-11-23T03:00:00.000Z',
      },
    ])
    .run();

  // 4) Unsummarized story on 2026-11-23: excluded from both reads.
  writer.insert(schema.stories).values({ editionDate: '2026-11-23', headline: 'Unsummarized' }).run();

  editions = await import('../lib/editions.ts');
});

describe('console edition reads', () => {
  test('getEditionRow returns the rejected status and its stored reason', () => {
    const row = editions.getEditionRow('2026-11-22');
    expect(row?.status).toBe('rejected');
    expect(row?.rejectionReason).toBe('not today');
  });

  test('a draft row stays a draft with no reason — rejected is distinct', () => {
    const row = editions.getEditionRow('2026-11-21');
    expect(row?.status).toBe('draft');
    expect(row?.rejectionReason).toBeNull();
  });

  test('listEditionRows (Recent editions) surfaces the rejection', () => {
    const rows = editions.listEditionRows();
    const rejected = rows.find((r) => r.date === '2026-11-22');
    expect(rejected?.status).toBe('rejected');
    expect(rejected?.rejectionReason).toBe('not today');
  });

  test('getEditionView (the reader page) carries the rejection, reason, and historical v2 stories', () => {
    const view = editions.getEditionView('2026-11-22');
    expect(view?.row.status).toBe('rejected');
    expect(view?.row.rejectionReason).toBe('not today');
    expect(view?.stories).toHaveLength(1);
    expect(view?.stories[0]?.headlineEn).toBe('Nvidia posts record revenue');
  });

  test('listEditionStoryRefs returns the summarized stories with their IDs (Step 10 deep dive)', () => {
    const refs = editions.listEditionStoryRefs('2026-11-22');
    expect(refs).toHaveLength(1);
    expect(refs[0]?.headlineEn).toBe('Nvidia posts record revenue');
    expect(typeof refs[0]?.storyId).toBe('number');
    expect(editions.listEditionStoryRefs('2026-11-21')).toEqual([]);
  });

  test('getEditionView and listEditionStoryRefs stay 1:1 across PROMPT_VERSION and legacy fallback rows', () => {
    const view = editions.getEditionView('2026-11-23');
    const refs = editions.listEditionStoryRefs('2026-11-23');
    expect(refs.map((r) => r.headlineEn)).toEqual(['Legacy v1 story', 'Current prompt story', 'Tie-winner v1 story']);
    expect(view?.stories.map((s) => ({ storyId: s.storyId, headlineEn: s.headlineEn }))).toEqual(refs);
  });
});

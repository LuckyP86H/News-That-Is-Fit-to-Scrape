// The console's read model over the editions table (PR #16 review, item 1):
// a persisted rejection must come back out of the console's own reads —
// status 'rejected', distinct from 'draft', with its reason — not just sit
// in the database. NEWSROOM_DB is pointed at a temp file before any module
// that computes the default database path is imported, so this test never
// touches the real .data database.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  // Step 10: one summarized story on the rejected date, for the story-refs read.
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

  test('getEditionView (the reader page) carries the rejection and reason', () => {
    const view = editions.getEditionView('2026-11-22');
    expect(view?.row.status).toBe('rejected');
    expect(view?.row.rejectionReason).toBe('not today');
  });

  test('listEditionStoryRefs returns the summarized stories with their IDs (Step 10 deep dive)', () => {
    const refs = editions.listEditionStoryRefs('2026-11-22');
    expect(refs).toHaveLength(1);
    expect(refs[0]?.headlineEn).toBe('Nvidia posts record revenue');
    expect(typeof refs[0]?.storyId).toBe('number');
    expect(editions.listEditionStoryRefs('2026-11-21')).toEqual([]);
  });
});

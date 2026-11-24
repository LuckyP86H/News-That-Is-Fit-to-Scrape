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
});

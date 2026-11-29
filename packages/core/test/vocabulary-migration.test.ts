import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { expect, test } from 'vitest';
import { getEditionStories, openDb } from '../src/db/index.ts';
import { PROMPT_VERSION } from '../src/index.ts';

// A database that already holds summaries, as production does, upgraded through
// migration 0004: its cards must keep showing.
test('migration 0004 marks stored summaries as legacy and keeps their cards', () => {
  const dir = mkdtempSync(join(tmpdir(), 'newsroom-migration-'));
  const before = join(dir, 'drizzle');
  cpSync(fileURLToPath(new URL('../drizzle', import.meta.url)), before, { recursive: true });
  const journalPath = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((e) => e.idx < 4);
  writeFileSync(journalPath, JSON.stringify(journal));

  const path = join(dir, 'newsroom.db');
  const sqlite = new Database(path);
  migrate(drizzle({ client: sqlite }), { migrationsFolder: before });
  const cards = [{ term: 'revenue', definitionEn: 'Money earned', glossZh: '营收' }];
  sqlite.exec(`INSERT INTO stories (id, editionDate, headline) VALUES (1, '2026-11-22', 'T')`);
  sqlite
    .prepare(
      `INSERT INTO summaries (storyId, promptVersion, headlineEn, summaryEn, headlineZh, summaryZh, vocabulary, model)
       VALUES (1, ?, 'Headline', 'Summary.', '标题', '摘要。', ?, 'mock')`,
    )
    .run(PROMPT_VERSION, JSON.stringify(cards));
  sqlite.close();

  const db = openDb(path);

  expect(db.$client.prepare('SELECT vocabularyState FROM summaries').all()).toEqual([{ vocabularyState: 'legacy' }]);
  expect(getEditionStories(db, '2026-11-22')[0]?.vocabulary).toEqual(cards);
});

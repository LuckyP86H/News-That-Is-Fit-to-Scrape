// Database access for activities and the console. Node-only: never import this from workflow code.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.ts';

export * as schema from './schema.ts';
export type Db = ReturnType<typeof openDb>;

/** Repo-root .data/ directory (gitignored): SQLite file, generated editions, logs. */
export const DATA_DIR = fileURLToPath(new URL('../../../../.data/', import.meta.url));
export const DEFAULT_DB_PATH = process.env.NEWSROOM_DB ?? `${DATA_DIR}newsroom.db`;
const MIGRATIONS = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Opens (and migrates) the newsroom database. Use ':memory:' in tests. */
export function openDb(path: string = DEFAULT_DB_PATH) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL'); // the worker writes while the console reads
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle({ client: sqlite, schema });
  migrate(db, { migrationsFolder: MIGRATIONS });
  return db;
}

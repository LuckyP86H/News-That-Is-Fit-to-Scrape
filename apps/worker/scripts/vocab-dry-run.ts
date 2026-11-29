// Dry run of the vocabulary check over one stored edition, with the real local
// model. The source database is opened read-only and copied; every write goes
// to the copy.
//
//   node apps/worker/scripts/vocab-dry-run.ts <date> <path/to/newsroom.db>
//
// Prints one Markdown table row per card.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { asc, eq } from 'drizzle-orm';
import { createActivities, defaultDeps } from '../src/activities/index.ts';

const [date, source] = process.argv.slice(2);
if (!date || !source) throw new Error('usage: vocab-dry-run.ts <YYYY-MM-DD> <newsroom.db>');
const promptVersion = process.env.DRY_RUN_PROMPT_VERSION ?? 'v2';

const copy = join(mkdtempSync(join(tmpdir(), 'vocab-dry-run-')), 'newsroom.db');
execFileSync('sqlite3', ['-readonly', source, `.backup '${copy}'`]);

const db = openDb(copy);
db.delete(schema.vocabularyVerdicts).run();
const acts = createActivities(defaultDeps({ db }));
const stories = db
  .select({ id: schema.stories.id })
  .from(schema.stories)
  .where(eq(schema.stories.editionDate, date))
  .orderBy(asc(schema.stories.id))
  .all();

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');
console.log('| Story | Card | Definition | Verdict | By | Reason |');
console.log('|---|---|---|---|---|---|');
for (const { id } of stories) {
  const started = Date.now();
  try {
    await new MockActivityEnvironment().run(acts.checkVocabulary, { storyId: id, promptVersion });
  } catch (err) {
    console.error(`story ${id}: check failed: ${String(err).slice(0, 200)}`);
  }
  console.error(`story ${id}: ${((Date.now() - started) / 1000).toFixed(1)}s`);
  for (const v of db
    .select()
    .from(schema.vocabularyVerdicts)
    .where(eq(schema.vocabularyVerdicts.storyId, id))
    .orderBy(asc(schema.vocabularyVerdicts.position))
    .all()) {
    console.log(
      `| ${id} | ${cell(v.term)} | ${cell(v.definitionEn)} | ${v.status} | ${v.checker ?? ''} | ${cell(v.reason)} |`,
    );
  }
}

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
import { PROMPT_VERSION } from '@newsroom/core';
import { openDb, schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { and, asc, eq } from 'drizzle-orm';
import { createActivities, defaultDeps } from '../src/activities/index.ts';

const [date, source] = process.argv.slice(2);
if (!date || !source) throw new Error('usage: vocab-dry-run.ts <YYYY-MM-DD> <newsroom.db>');
const promptVersion = process.env.DRY_RUN_PROMPT_VERSION ?? PROMPT_VERSION;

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
  const verdicts = db
    .select()
    .from(schema.vocabularyVerdicts)
    .where(and(eq(schema.vocabularyVerdicts.storyId, id), eq(schema.vocabularyVerdicts.promptVersion, promptVersion)))
    .orderBy(asc(schema.vocabularyVerdicts.position))
    .all();
  if (verdicts.length === 0) {
    console.error(`story ${id}: no verdict rows (no ${promptVersion} summary, no cards, or the check failed early)`);
  }
  for (const v of verdicts) {
    console.log(
      `| ${id} | ${cell(v.term)} | ${cell(v.definitionEn)} | ${v.status} | ${v.checker ?? ''} | ${cell(v.reason)} |`,
    );
  }
}

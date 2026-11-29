// Manual export of one published edition to R2:
//   `pnpm export:edition <YYYY-MM-DD>` (root) or
//   `pnpm --filter @newsroom/worker export:edition <YYYY-MM-DD>`
// Runs the same exportEdition activity code the workflow calls (Step 12
// item 4), directly — no Temporal server needed — for backfills (item 5)
// and for runs where the workflow's export gave up. Refusals (edition
// not published) and configuration errors exit non-zero with the
// activity's message. Credentials come from the Step 12 secrets file
// (see activities/publish.ts); this script holds none. With
// NEWSROOM_EXPORT_DIR set the objects go to that directory instead, and
// the secrets file is never opened.
import { parseEditionDate } from '@newsroom/core';
import { openDb } from '@newsroom/core/db';
import { publishActivities } from './activities/publish.ts';

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: export:edition <YYYY-MM-DD>');
  process.exit(1);
}

try {
  const editionDate = parseEditionDate(args[0] ?? '');
  const acts = publishActivities({ db: openDb() });
  const result = await acts.exportEdition({ editionDate });
  console.log(`Exported edition ${result.editionDate}: ${result.keys.join(', ')}`);
} catch (err) {
  console.error(`export:edition: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

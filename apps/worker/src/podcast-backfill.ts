// Finds published editions with no episode, and makes them on request:
//   `pnpm podcast:backfill [--language en|zh] [--from DATE] [--to DATE] [--limit N] [--make]`
// Without --make it only lists them and the estimated speech cost: nothing is
// started and no provider is called. With --make it runs `episodeWorkflow` for
// each, oldest first, one at a time, under the same IDs the daily edition uses,
// and needs a running worker.
import { parseArgs } from 'node:util';
import { PODCAST_LANGUAGES, type PodcastLanguage, parseEditionDate } from '@newsroom/core';
import { openDb, schema } from '@newsroom/core/db';
import { Client, Connection, WorkflowIdReusePolicy } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { roleSpecs } from './activities/deps.ts';
import { loadNewsroomConfig, loadSecrets } from './config.ts';
import { type MissingEpisode, missingEpisodes, runBackfill, speechEstimateUsd } from './podcast/backfill.ts';
import { loadPodcastConfig } from './podcast/config.ts';
import { TASK_QUEUE } from './queues.ts';
import { episodeWorkflow } from './workflows/index.ts';

const USAGE = 'Usage: pnpm podcast:backfill [--language en|zh] [--from DATE] [--to DATE] [--limit N] [--make]';
const DEFAULT_LIMIT = 3;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function options() {
  try {
    const { values } = parseArgs({
      options: {
        language: { type: 'string' },
        from: { type: 'string' },
        to: { type: 'string' },
        limit: { type: 'string' },
        make: { type: 'boolean', default: false },
      },
    });
    const limit = values.limit === undefined ? DEFAULT_LIMIT : Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1) fail('--limit must be a whole number, 1 or more');
    return {
      language: values.language,
      from: values.from === undefined ? undefined : parseEditionDate(values.from),
      to: values.to === undefined ? undefined : parseEditionDate(values.to),
      limit,
      make: values.make,
    };
  } catch (err) {
    fail(`${err instanceof Error ? err.message : String(err)}\n${USAGE}`);
  }
}

const { language, from, to, limit, make } = options();
if (from && to && from > to) fail('--from must not be after --to');
const config = loadPodcastConfig();
const enabled = PODCAST_LANGUAGES.filter((l) => config.languages[l].enabled);
if (language !== undefined && !(enabled as string[]).includes(language)) {
  fail(`--language must be a switched-on language (${enabled.join(', ') || 'none'}; config/podcast.json)`);
}
const languages = language === undefined ? enabled : [language as PodcastLanguage];
if (languages.length === 0) fail('No podcast language is switched on (config/podcast.json)');

const db = openDb();
const missing = missingEpisodes({
  editions: db.select().from(schema.editions).all(),
  episodes: db.select().from(schema.episodes).all(),
  languages,
  from,
  to,
});
if (missing.length === 0) {
  console.log('Nothing to backfill: every published edition in range has its episodes.');
  process.exit(0);
}

const batch = missing.slice(0, limit);
const estimate = batch.reduce((sum, e) => sum + speechEstimateUsd(config, e.language), 0);
console.log(`Missing: ${missing.length}. This run covers ${batch.length} (--limit ${limit}), oldest first:`);
for (const e of batch) {
  console.log(
    `  ${e.editionDate} ${e.language}${e.failure ? `  (last attempt failed: ${e.failure.slice(0, 160)})` : ''}`,
  );
}
console.log(
  `Speech at list price: about $${estimate.toFixed(2)} (a free-tier key is not charged; scripts not included).`,
);
// Read only to say which models the worker is set to use; the worker loads its own.
// The same roleSpecs the worker uses, so NEWSROOM_HOSTED_ROLES tiers (e.g.
// checker-only, or none) are reported as they will actually run.
loadSecrets();
const specs = roleSpecs(loadNewsroomConfig().models, process.env);
// Without a scriptChecker chain the script check uses the checker role (podcast/script.ts).
const scriptLine = (hosted: string[] | undefined, label: string) =>
  hosted ? `${label}: the hosted models in config/newsroom.json, where a key is set` : `${label}: the LOCAL model`;
console.log(
  `${scriptLine(specs?.script, 'Scripts')}; ${scriptLine(specs?.scriptChecker ?? specs?.checker, 'script check')}. Speech still uses its provider.`,
);
if (!make) {
  console.log('Dry run: nothing was started. Add --make to make them.');
  process.exit(0);
}

const connect = loadClientConnectConfig();
const connection = await Connection.connect(connect.connectionOptions);
try {
  const client = new Client({ connection, namespace: connect.namespace ?? 'default' });
  const outcome = await runBackfill(batch, async ({ editionDate, language }: MissingEpisode) => {
    console.log(`Making ${editionDate} ${language}…`);
    const result = await client.workflow.execute(episodeWorkflow, {
      taskQueue: TASK_QUEUE,
      workflowId: `episode-${editionDate}-${language}`,
      args: [{ editionDate, language }],
      workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
    });
    console.log(
      `  ready: ${result.durationSeconds} s${result.pageUpdated ? '' : ' (page not re-exported: run pnpm export:edition)'}`,
    );
  });
  console.log(`Made ${outcome.made.length} of ${batch.length}.`);
  if (outcome.failed) {
    const { episode, reason } = outcome.failed;
    console.error(`Stopped at ${episode.editionDate} ${episode.language}: ${reason}`);
    console.error('If it says the workflow already ran or is running, check it, then use podcast:make --fresh.');
    process.exitCode = 1;
  }
} finally {
  await connection.close();
}

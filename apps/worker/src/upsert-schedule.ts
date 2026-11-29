// Creates or updates the daily edition schedule:
//   `pnpm schedule:upsert` (from the repo root) or
//   `pnpm --filter @newsroom/worker schedule:upsert`
// Idempotent: the first run creates the schedule, later runs update it to the
// spec in src/schedule.ts (and unpause it). Needs a running Temporal server —
// locally, the persistent dev server from plan Step 6 (`--db-filename`), so
// the schedule survives restarts.
// Podcasts are off unless asked for on every upsert:
//   NEWSROOM_PODCAST_LANGUAGES=en,zh pnpm schedule:upsert
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { DAILY_SCHEDULE_ID, podcastLanguagesFromEnv, upsertDailyEditionSchedule } from './schedule.ts';

const podcastLanguages = podcastLanguagesFromEnv(process.env.NEWSROOM_PODCAST_LANGUAGES);
const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const outcome = await upsertDailyEditionSchedule(client.schedule, podcastLanguages);
  const description = await client.schedule.getHandle(DAILY_SCHEDULE_ID).describe();
  const next = description.info.nextActionTimes.map((d) => d.toISOString()).join(', ');
  console.log(
    `Schedule ${DAILY_SCHEDULE_ID} ${outcome}: 06:30 America/Toronto daily, overlap SKIP, catch-up 12 hours. Next runs: ${next}`,
  );
  console.log(
    podcastLanguages.length > 0
      ? `Podcast episodes: ${podcastLanguages.join(', ')}`
      : 'Podcast episodes: none (set NEWSROOM_PODCAST_LANGUAGES, e.g. en,zh, to enable audition-passed languages)',
  );
} finally {
  await connection.close();
}

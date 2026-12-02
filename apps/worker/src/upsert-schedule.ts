// Creates or updates the schedules:
//   `pnpm schedule:upsert` (from the repo root) or
//   `pnpm --filter @newsroom/worker schedule:upsert`
// Idempotent: the first run creates each schedule, later runs update it to the
// spec in src/schedule.ts. Needs a running Temporal server — locally, the
// persistent dev server from plan Step 6 (`--db-filename`), so the schedules
// survive restarts.
// - daily-edition: news every morning, never episodes; an update unpauses it,
//   because the news always runs.
// - weekly-episode: the weekly show, Saturday 08:00, in the languages asked for
//   on every upsert; an update keeps it paused if it is paused (the podcast
//   off switch). Without languages it is not created:
//     NEWSROOM_PODCAST_LANGUAGES=en pnpm schedule:upsert
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import {
  DAILY_SCHEDULE_ID,
  podcastLanguagesFromEnv,
  upsertDailyEditionSchedule,
  upsertWeeklyEpisodeSchedule,
  WEEKLY_EPISODE_SCHEDULE_ID,
} from './schedule.ts';

const podcastLanguages = podcastLanguagesFromEnv(process.env.NEWSROOM_PODCAST_LANGUAGES);
const config = loadClientConnectConfig();
const connection = await Connection.connect(config.connectionOptions);
const nextRuns = async (client: Client, id: string) =>
  (await client.schedule.getHandle(id).describe()).info.nextActionTimes.map((d) => d.toISOString()).join(', ');
try {
  const client = new Client({ connection, namespace: config.namespace ?? 'default' });
  const daily = await upsertDailyEditionSchedule(client.schedule);
  console.log(
    `Schedule ${DAILY_SCHEDULE_ID} ${daily}: 06:30 America/Toronto daily, news only, overlap SKIP, catch-up 12 hours. Next runs: ${await nextRuns(client, DAILY_SCHEDULE_ID)}`,
  );
  if (podcastLanguages.length === 0) {
    console.log(
      `Schedule ${WEEKLY_EPISODE_SCHEDULE_ID}: not changed (set NEWSROOM_PODCAST_LANGUAGES, e.g. en, for the weekly show)`,
    );
  } else {
    const weekly = await upsertWeeklyEpisodeSchedule(client.schedule, podcastLanguages);
    const paused = (await client.schedule.getHandle(WEEKLY_EPISODE_SCHEDULE_ID).describe()).state.paused;
    console.log(
      `Schedule ${WEEKLY_EPISODE_SCHEDULE_ID} ${weekly}: Saturday 08:00 America/Toronto, ${podcastLanguages.join(', ')}${paused ? ', PAUSED (podcasts are off; unpause to resume)' : ''}. Next runs: ${await nextRuns(client, WEEKLY_EPISODE_SCHEDULE_ID)}`,
    );
  }
} finally {
  await connection.close();
}

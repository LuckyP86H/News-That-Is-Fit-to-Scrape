// Creates or updates the schedules:
//   `pnpm schedule:upsert` (from the repo root) or
//   `pnpm --filter @newsroom/worker schedule:upsert`
// Idempotent: the first run creates each schedule, later runs update it to the
// spec in src/schedule.ts. Needs a running Temporal server — locally, the
// persistent dev server from plan Step 6 (`--db-filename`), so the schedules
// survive restarts.
// - daily-edition: news on weekdays (Mon–Fri 06:30), never episodes; an update
//   unpauses it, because weekday news always runs.
// - weekly-episode: the weekly show, Saturday 08:00, defaulting to English
//   (`en`); override with NEWSROOM_PODCAST_LANGUAGES (e.g. `en,zh` or `none`).
//   An update keeps it paused if it is paused (the podcast off switch).
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import {
  DAILY_SCHEDULE_ID,
  liveScheduleDrift,
  podcastLanguagesFromEnv,
  scheduleDriftWarning,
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
  const before = await liveScheduleDrift(client.schedule);
  if (before.length > 0) console.log(`Applying the code's schedules over: ${before.join('; ')}`);
  const daily = await upsertDailyEditionSchedule(client.schedule);
  console.log(
    `Schedule ${DAILY_SCHEDULE_ID} ${daily}: Mon-Fri 06:30 America/Toronto, news only, overlap SKIP, catch-up 12 hours. Next runs: ${await nextRuns(client, DAILY_SCHEDULE_ID)}`,
  );
  if (podcastLanguages.length === 0) {
    console.log(
      `Schedule ${WEEKLY_EPISODE_SCHEDULE_ID}: not changed (NEWSROOM_PODCAST_LANGUAGES opted out; unset or pass en/zh to upsert)`,
    );
  } else {
    const weekly = await upsertWeeklyEpisodeSchedule(client.schedule, podcastLanguages);
    const paused = (await client.schedule.getHandle(WEEKLY_EPISODE_SCHEDULE_ID).describe()).state.paused;
    console.log(
      `Schedule ${WEEKLY_EPISODE_SCHEDULE_ID} ${weekly}: Saturday 08:00 America/Toronto, ${podcastLanguages.join(', ')}${paused ? ', PAUSED (podcasts are off; unpause to resume)' : ''}. Next runs: ${await nextRuns(client, WEEKLY_EPISODE_SCHEDULE_ID)}`,
    );
  }
  // What the worker, pnpm status and the morning check compare: it must agree now.
  const left = await liveScheduleDrift(client.schedule);
  if (left.length > 0) {
    console.error(scheduleDriftWarning(left));
    if (left.some((line) => line.startsWith(DAILY_SCHEDULE_ID))) process.exitCode = 1;
  } else {
    console.log('The live schedules match the code.');
  }
} finally {
  await connection.close();
}

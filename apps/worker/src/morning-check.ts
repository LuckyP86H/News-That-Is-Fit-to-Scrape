// The morning check (plan Next 4, "Dependable mornings"): one macOS
// notification when today's edition is missing, failed, unpublished, short of
// stories or not on the web, so a bad morning is noticed without opening the
// app. The LaunchAgent com.newsroom.morning-check runs it Mon–Fri at 08:00.
//   pnpm morning:check                                    # today
//   pnpm morning:check --date 2026-11-30 --min-stories 15
//   pnpm morning:check --dry-run                          # print instead of notifying
// While today's edition is still running it waits for the run (up to
// --wait-minutes), so a slow morning is judged when it ends, not before.
// Read-only, like `pnpm status`. Like edition:report, exit 0 whenever the
// morning was judged, good or bad (the notification is the signal); exit 1
// only when the check itself could not run, which is notified too.
import { parseArgs } from 'node:util';
import { type EditionDate, editionDateForInstant, parseEditionDate } from '@newsroom/core';
import { type Db, DEFAULT_DB_PATH, dailyStatus, openDbReadOnly, type RunLookup } from '@newsroom/core/db';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { loadNewsroomConfig } from './config.ts';
import { errorMessage, temporalRunLookup } from './edition-runs.ts';
import { checkMorning, type MorningLook, type MorningNotification, notifyMac } from './morning.ts';
import { liveScheduleDrift, scheduleDriftWarning } from './schedule.ts';

const EDITION_TIME_ZONE = process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto';
const USAGE = 'Usage: morning:check [--date YYYY-MM-DD] [--min-stories N] [--wait-minutes N] [--dry-run]';
/** The plan's own target is 15 stories a morning; below 10 is clearly a bad one. */
const DEFAULT_MIN_STORIES = 10;
/** Editions have taken up to 71 minutes; the check starts 90 minutes after the 06:30 slot. */
const DEFAULT_WAIT_MINUTES = 150;
const GRACE_MINUTES = 10;
const POLL_SECONDS = 60;

function stamp(): string {
  return new Date().toISOString();
}

let date: EditionDate;
let minStories: number;
let waitMinutes: number;
let dryRun: boolean;
try {
  const { values } = parseArgs({
    options: {
      date: { type: 'string' },
      'min-stories': { type: 'string' },
      'wait-minutes': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
    allowPositionals: false,
  });
  const whole = (name: string, value: string | undefined, fallback: number) => {
    if (value === undefined) return fallback;
    if (!/^\d{1,4}$/.test(value)) throw new Error(`--${name} must be a whole number, not "${value}"`);
    return Number(value);
  };
  date = values.date ? parseEditionDate(values.date) : editionDateForInstant(new Date(), EDITION_TIME_ZONE);
  minStories = whole('min-stories', values['min-stories'], DEFAULT_MIN_STORIES);
  waitMinutes = whole('wait-minutes', values['wait-minutes'], DEFAULT_WAIT_MINUTES);
  dryRun = values['dry-run'] ?? false;
} catch (err) {
  console.error(errorMessage(err));
  console.error(USAGE);
  process.exit(1);
}

const notify = async (notification: MorningNotification) => {
  if (dryRun) {
    console.log(`[dry run] would notify: ${notification.title} | ${notification.subtitle} | ${notification.message}`);
    return;
  }
  await notifyMac(notification);
  console.log(`${stamp()} notified: ${notification.message}`);
};

let db: Db | undefined;
let connection: Connection | undefined;
try {
  db = openDbReadOnly();
  const prices = loadNewsroomConfig().prices;
  let runs: RunLookup | undefined;
  let connectError: string | undefined;
  const look = async (): Promise<MorningLook> => {
    // Connect on demand: after the Mac wakes, the server may need a moment.
    if (!runs) {
      try {
        const config = loadClientConnectConfig();
        connection = await Connection.connect(config.connectionOptions);
        runs = temporalRunLookup(
          new Client({ connection, namespace: config.namespace ?? 'default' }),
          EDITION_TIME_ZONE,
        );
        connectError = undefined;
      } catch (err) {
        connectError = `cannot connect: ${errorMessage(err)}`;
      }
    }
    const report = await dailyStatus({
      db: db as Db,
      from: date,
      to: date,
      timeZone: EDITION_TIME_ZONE,
      prices,
      now: new Date(),
      ...(runs ? { runs } : {}),
    });
    const day = report.days[0];
    if (!day) throw new Error(`no status for ${date}`);
    const temporalError = connectError ?? report.temporalError;
    if (temporalError) return { day, temporalError, timeZone: EDITION_TIME_ZONE };
    return { day, schedule: report.schedule ?? null, timeZone: EDITION_TIME_ZONE };
  };
  await checkMorning(
    {
      look,
      notify,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => Date.now(),
      log: (line) => console.log(`${stamp()} ${line}`),
    },
    { minStories, waitMinutes, graceMinutes: GRACE_MINUTES, pollSeconds: POLL_SECONDS },
  );
  // A deploy that skipped `pnpm schedule:upsert` leaves the old schedule running
  // (recurring: PR #63, PR #67's retry policy): say so every morning until fixed.
  if (connection) {
    try {
      const config = loadClientConnectConfig();
      const client = new Client({ connection, namespace: config.namespace ?? 'default' });
      const drift = await liveScheduleDrift(client.schedule);
      if (drift.length > 0) {
        console.log(`${stamp()} ${scheduleDriftWarning(drift)}`);
        await notify({
          title: 'Cicada',
          subtitle: `Morning check, ${date}`,
          message: `The live schedule differs from the code (${drift.map((d) => d.split(':')[0]).join(', ')}). Run pnpm schedule:upsert.`,
        });
      }
    } catch (err) {
      console.error(`${stamp()} could not compare the live schedules with the code: ${errorMessage(err)}`);
    }
  }
} catch (err) {
  // A check that cannot run must not stay silent: that would read as a good morning.
  const message = `The morning check could not run: ${errorMessage(err)} (database ${DEFAULT_DB_PATH}).`;
  console.error(`${stamp()} ${message}`);
  try {
    await notify({ title: 'Cicada', subtitle: `Morning check, ${date}`, message });
  } catch (notifyErr) {
    console.error(`${stamp()} and the notification failed too: ${errorMessage(notifyErr)}`);
  }
  process.exitCode = 1;
} finally {
  db?.$client.close();
  await connection?.close();
}

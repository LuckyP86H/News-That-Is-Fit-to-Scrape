// What Cicada made, missed or failed on each recent day (plan Next 4):
//   pnpm status                          # the last 14 days, today included
//   pnpm status --days 30
//   pnpm status --from 2026-11-20 --to 2026-11-27
// Read-only: the database is opened read-only and Temporal is only described,
// listed and queried. When Temporal cannot be reached the report still prints,
// from the database alone, and says so. Exit 0 whenever a report prints.
import { parseArgs } from 'node:util';
import { type EditionDate, editionDateForInstant, parseEditionDate } from '@newsroom/core';
import { DEFAULT_DB_PATH, dailyStatus, monthSpend, openDbReadOnly, type RunLookup, shiftDate } from '@newsroom/core/db';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { loadNewsroomConfig } from './config.ts';
import { errorMessage, temporalRunLookup } from './edition-runs.ts';
import { loadPodcastConfig } from './podcast/config.ts';
import { liveScheduleDrift, scheduleDriftWarning } from './schedule.ts';
import { formatStatus } from './status-format.ts';

const EDITION_TIME_ZONE = process.env.NEWSROOM_TIME_ZONE ?? 'America/Toronto';
const USAGE = 'Usage: status [--days N] [--from YYYY-MM-DD] [--to YYYY-MM-DD]';

let from: EditionDate;
let to: EditionDate;
try {
  const { values } = parseArgs({
    options: { days: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } },
    allowPositionals: false,
  });
  const today = editionDateForInstant(new Date(), EDITION_TIME_ZONE);
  to = values.to ? parseEditionDate(values.to) : today;
  if (values.from && values.days) throw new Error('Give --from or --days, not both');
  if (values.days !== undefined && !/^[1-9]\d{0,2}$/.test(values.days)) {
    throw new Error(`--days must be a whole number from 1 to 999, not "${values.days}"`);
  }
  from = values.from ? parseEditionDate(values.from) : shiftDate(to, Number(values.days ?? 14) - 1);
  if (from > to) throw new Error(`--from ${from} is after --to ${to}`);
} catch (err) {
  console.error(errorMessage(err));
  console.error(USAGE);
  process.exit(1);
}

let db: ReturnType<typeof openDbReadOnly>;
try {
  db = openDbReadOnly();
} catch (err) {
  console.error(`status: cannot open ${DEFAULT_DB_PATH} read-only: ${errorMessage(err)}`);
  process.exit(1);
}

let connection: Connection | undefined;
let client: Client | undefined;
let runs: RunLookup | undefined;
let connectError: string | undefined;
try {
  const config = loadClientConnectConfig();
  connection = await Connection.connect(config.connectionOptions);
  client = new Client({ connection, namespace: config.namespace ?? 'default' });
  runs = temporalRunLookup(client, EDITION_TIME_ZONE);
} catch (err) {
  connectError = `cannot connect: ${errorMessage(err)}`;
}

try {
  const prices = loadNewsroomConfig().prices;
  const report = await dailyStatus({
    db,
    from,
    to,
    timeZone: EDITION_TIME_ZONE,
    prices,
    ...(runs ? { runs } : {}),
  });
  // A failed connection is reported like any other Temporal error.
  // The month so far, counted as the speech cap counts it, with text beside it.
  const spend = { month: monthSpend(db, new Date(), prices), speechCapUsd: loadPodcastConfig().budget.monthlyCapUsd };
  console.log(
    formatStatus(connectError ? { ...report, temporalAsked: true, temporalError: connectError } : report, spend),
  );
  // A deploy that skipped `pnpm schedule:upsert` leaves the old schedule running.
  if (client) {
    try {
      const warning = scheduleDriftWarning(await liveScheduleDrift(client.schedule));
      if (warning) console.log(`\nWarning: ${warning}`);
    } catch (err) {
      console.log(`\nCould not compare the live schedules with the code: ${errorMessage(err)}`);
    }
  }
} catch (err) {
  console.error(`status: ${errorMessage(err)}`);
  process.exitCode = 1;
} finally {
  db.$client.close();
  await connection?.close();
}

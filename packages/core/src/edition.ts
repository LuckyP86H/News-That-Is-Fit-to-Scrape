/** An edition date in the edition's own time zone, formatted YYYY-MM-DD. */
export type EditionDate = string & { readonly __brand: 'EditionDate' };

const EDITION_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function parseEditionDate(value: string): EditionDate {
  if (!EDITION_DATE.test(value)) {
    throw new Error(`Invalid edition date "${value}", expected YYYY-MM-DD`);
  }
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    throw new Error(`Edition date "${value}" does not exist`);
  }
  return value as EditionDate;
}

/**
 * The workflow ID of a manually started edition (console "Run now", the
 * `start-edition` CLI): one ID per date, so Temporal refuses a second
 * concurrent manual run for the same edition.
 *
 * Schedule-started runs are the exception, and this function's contract no
 * longer covers them: the daily Schedule's action cannot template a
 * per-date ID (its `workflowId` is one static string), so the server gives
 * each scheduled firing its own schedule-prefixed ID. A scheduled run is
 * bound to its edition date by the server-set search attributes
 * (`TemporalScheduledById` + `TemporalScheduledStartTime`), and the console
 * resolves a date's run across both ID spaces — this ID first, then the
 * scheduled runs for that date's slot (PR #17 review fix). The duplicate-run
 * protection for a date therefore lives in that resolution plus the
 * console's start guard, not in this ID alone.
 */
export function editionWorkflowId(date: EditionDate): string {
  return `edition-${date}`;
}

/** The daily edition Schedule's ID (plan Step 6), shared by the worker that upserts it and the console that resolves its runs. */
export const DAILY_EDITION_SCHEDULE_ID = 'daily-edition';

/**
 * The system search attribute Temporal sets on every workflow a Schedule
 * starts: the ID of the schedule that started it (Temporal Platform docs,
 * "Default Search Attributes"). Together with
 * `SCHEDULED_START_TIME_ATTRIBUTE` it is how the console finds a
 * schedule-started run for a given edition date (PR #17 review fix).
 */
export const SCHEDULED_BY_ID_ATTRIBUTE = 'TemporalScheduledById';

/**
 * The system search attribute Temporal sets on every workflow a Schedule starts:
 * the time that run was scheduled to start, per the schedule's spec (Temporal
 * Platform docs, "Default Search Attributes"). Verified in Step 6 against the
 * TypeScript SDK 1.26 typings: `workflowInfo()` exposes it as
 * `searchAttributes['TemporalScheduledStartTime']`, a `Date[]` (Datetime values
 * decode to Dates). It is the *nominal* time — for a catch-up or backfill run
 * it stays the missed/past slot, unlike the workflow's actual start time.
 */
export const SCHEDULED_START_TIME_ATTRIBUTE = 'TemporalScheduledStartTime';

/** The calendar date (YYYY-MM-DD) of an instant in the given IANA time zone. */
export function editionDateForInstant(instant: Date, timeZone: string): EditionDate {
  return parseEditionDate(new Intl.DateTimeFormat('en-CA', { timeZone }).format(instant));
}

/** True when `date` falls on Saturday or Sunday. */
export function isWeekendDate(date: EditionDate): boolean {
  const day = new Date(Date.parse(`${date}T12:00:00Z`)).getUTCDay();
  return day === 0 || day === 6;
}

export interface EditionDateResolution {
  /** Explicit date from a manual run. Always wins when present. */
  explicitDate?: string;
  /**
   * The schedule's scheduled start time for this run (the
   * `TemporalScheduledStartTime` search attribute), as a Date or an ISO
   * string. Absent for manual runs; ignored when unparseable.
   */
  scheduledStartTime?: Date | string | null;
  /** Fallback clock: "now", used when neither of the above yields a date. */
  now: Date;
  /** Time zone that decides which calendar date an instant belongs to. */
  timeZone: string;
}

/**
 * Decides which date an edition belongs to (plan Sections 2.3 #6 and 5, Step 6).
 * Precedence: an explicit `editionDate` (manual runs) wins; otherwise the
 * schedule's scheduled start time, converted to a calendar date in the edition
 * time zone — so a run that fires late (catch-up) or for a past window
 * (backfill) still editions the slot it was scheduled for, not today;
 * otherwise today in the edition time zone. Pure and deterministic, so both
 * the `resolveEditionDate` activity and tests use this one implementation.
 */
export function resolveEditionDate(resolution: EditionDateResolution): EditionDate {
  if (resolution.explicitDate !== undefined) {
    return parseEditionDate(resolution.explicitDate);
  }
  const scheduled = resolution.scheduledStartTime;
  if (scheduled !== undefined && scheduled !== null && scheduled !== '') {
    const instant = scheduled instanceof Date ? scheduled : new Date(scheduled);
    if (!Number.isNaN(instant.getTime())) {
      return editionDateForInstant(instant, resolution.timeZone);
    }
  }
  return editionDateForInstant(resolution.now, resolution.timeZone);
}

/** Stages reported by the edition workflow's progress query (Step 5). */
export const EDITION_STAGES = [
  'starting',
  // At the sustainable-wake gate (proposal Track 1): a closed-lid DarkWake
  // started the run, which waits on durable timers until the Mac is properly
  // awake (or gives up 12 hours after its scheduled start).
  'waiting-for-wake',
  'fetching',
  'clustering',
  'summarizing',
  'rendering',
  'awaiting-approval',
  'publishing',
  'published',
  'rejected',
] as const;
export type EditionStage = (typeof EDITION_STAGES)[number];

// The daily edition Schedule (plan Section 5, Step 6): every weekday morning
// (Mon–Fri) at 06:30 America/Toronto, start `dailyEditionWorkflow` with no
// edition date — the workflow dates itself from the schedule's scheduled start
// time, so a run the Mac slept through still editions the morning it was
// scheduled for.
import {
  DAILY_EDITION_SCHEDULE_ID,
  PODCAST_LANGUAGES,
  type PodcastLanguage,
  parseApprovalTimeoutMs,
} from '@newsroom/core';
import {
  type RetryPolicy,
  ScheduleAlreadyRunning,
  type ScheduleClient,
  type ScheduleDescription,
  ScheduleNotFoundError,
  type ScheduleOptions,
  ScheduleOverlapPolicy,
} from '@temporalio/client';
import { TASK_QUEUE } from './queues.ts';

/** The daily schedule's ID; the value lives in @newsroom/core because the console resolves this schedule's runs by it. */
export const DAILY_SCHEDULE_ID = DAILY_EDITION_SCHEDULE_ID;

/** The edition's time zone (the same default the activities use). */
export const EDITION_TIME_ZONE = 'America/Toronto';

/**
 * The shipped weekday schedule spec. Kept pure (no client, no I/O) so tests can
 * pin the plan's choices: Mon–Fri 06:30 in America/Toronto, overlap SKIP, and a
 * 12-hour catch-up window — a 06:30 run missed while the Mac slept fires
 * once when it wakes, within 12 hours.
 *
 * The action passes `approval: 'auto'`, not an approval wait: an unattended
 * morning run must publish on its own. (The plan's Step 6 sketch showed
 * 'required' with the 2-hour timeout, which also ends in auto-publish; the
 * schedule deliberately uses the Step 5 'auto' default instead, so the
 * edition is ready when the morning starts rather than two hours later.
 * Recorded as a deviation in the Step 6 results.)
 *
 * The action deliberately sets no `workflowId`: the option is a single
 * static string, so it cannot name each day's `edition-<date>`; left unset,
 * the server gives every firing its own schedule-prefixed ID. The console
 * finds a date's scheduled run through the server-set
 * `TemporalScheduledById` / `TemporalScheduledStartTime` search attributes
 * (PR #17 review fix; see `editionWorkflowId` in @newsroom/core).
 */
export function dailyEditionScheduleOptions(podcastLanguages: readonly PodcastLanguage[] = []): ScheduleOptions {
  return {
    scheduleId: DAILY_SCHEDULE_ID,
    spec: {
      calendars: [{ dayOfWeek: { start: 'MONDAY', end: 'FRIDAY' }, hour: 6, minute: 30 }],
      timezone: EDITION_TIME_ZONE,
    },
    action: {
      type: 'startWorkflow',
      workflowType: 'dailyEditionWorkflow',
      taskQueue: TASK_QUEUE,
      args: [{ approval: 'auto', ...(podcastLanguages.length > 0 ? { podcastLanguages: [...podcastLanguages] } : {}) }],
      retry: {
        initialInterval: '2 minutes',
        backoffCoefficient: 2,
        maximumAttempts: 2,
        nonRetryableErrorTypes: ['InvalidDailyEditionInput', 'HostAsleep'],
      },
    },
    policies: {
      overlap: ScheduleOverlapPolicy.SKIP,
      catchupWindow: '12 hours',
    },
  };
}

/** Default weekly podcast languages when `NEWSROOM_PODCAST_LANGUAGES` is unset. */
export const DEFAULT_WEEKLY_PODCAST_LANGUAGES: readonly PodcastLanguage[] = ['en'];

/**
 * The podcast languages asked for in NEWSROOM_PODCAST_LANGUAGES ("en", "zh",
 * "en,zh", "none", or empty string). Case-insensitive; defaults to English
 * (`['en']`) when unset so `pnpm schedule:upsert` maintains the Saturday
 * English weekly show. Pass `none` (or `""`) to leave `weekly-episode`
 * untouched.
 */
export function podcastLanguagesFromEnv(value: string | undefined): PodcastLanguage[] {
  if (value === undefined) return [...DEFAULT_WEEKLY_PODCAST_LANGUAGES];
  const trimmed = value.trim();
  if (trimmed === '') return [];
  const asked = trimmed
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  if (asked.includes('none')) {
    if (asked.length === 1) return [];
    throw new Error('NEWSROOM_PODCAST_LANGUAGES: "none" cannot be combined with other values');
  }
  for (const language of asked) {
    if (!(PODCAST_LANGUAGES as readonly string[]).includes(language)) {
      throw new Error(
        `NEWSROOM_PODCAST_LANGUAGES: unknown language "${language}" (expected ${PODCAST_LANGUAGES.join(', ')}, or none)`,
      );
    }
  }
  return PODCAST_LANGUAGES.filter((l) => asked.includes(l));
}

/**
 * Creates the daily schedule, or updates it in place when it already exists —
 * re-running the setup is the normal way to change the spec, never an error.
 * An update also unpauses, so this doubles as the "unpause the local
 * schedule" step when returning from Temporal Cloud (plan Step 9, Option A).
 */
export async function upsertDailyEditionSchedule(
  schedule: ScheduleClient,
  podcastLanguages: readonly PodcastLanguage[] = [],
): Promise<'created' | 'updated'> {
  const options = dailyEditionScheduleOptions(podcastLanguages);
  try {
    await schedule.create(options);
    return 'created';
  } catch (err) {
    if (!(err instanceof ScheduleAlreadyRunning)) throw err;
    await schedule.getHandle(DAILY_SCHEDULE_ID).update(() => ({
      spec: options.spec,
      action: options.action,
      policies: options.policies,
      state: { paused: false },
    }));
    return 'updated';
  }
}

/** The weekly podcast schedule's ID (plan Next 3). Pausing it is the podcast off switch. */
export const WEEKLY_EPISODE_SCHEDULE_ID = 'weekly-episode';

/**
 * The weekly show: Saturday 08:00 America/Toronto, recapping the week's Mon–Fri
 * editions (at least 3 published editions in the 7-day window). The workflow
 * dates its week from the scheduled time; overlap SKIP and a 12-hour catch-up
 * as for the daily schedule.
 */
export function weeklyEpisodeScheduleOptions(languages: readonly PodcastLanguage[]): ScheduleOptions {
  return {
    scheduleId: WEEKLY_EPISODE_SCHEDULE_ID,
    spec: {
      calendars: [{ dayOfWeek: 'SATURDAY', hour: 8, minute: 0 }],
      timezone: EDITION_TIME_ZONE,
    },
    action: {
      type: 'startWorkflow',
      workflowType: 'weeklyEpisodeWorkflow',
      taskQueue: TASK_QUEUE,
      args: [{ languages: [...languages] }],
    },
    policies: {
      overlap: ScheduleOverlapPolicy.SKIP,
      catchupWindow: '12 hours',
    },
  };
}

/**
 * Creates the weekly schedule, or updates its spec in place. Unlike the daily
 * schedule, an update keeps the paused state: pausing this schedule is how
 * podcasts are switched off, and re-running the setup must not undo that.
 */
export async function upsertWeeklyEpisodeSchedule(
  schedule: ScheduleClient,
  languages: readonly PodcastLanguage[],
): Promise<'created' | 'updated'> {
  const options = weeklyEpisodeScheduleOptions(languages);
  try {
    await schedule.create(options);
    return 'created';
  } catch (err) {
    if (!(err instanceof ScheduleAlreadyRunning)) throw err;
    await schedule.getHandle(WEEKLY_EPISODE_SCHEDULE_ID).update((previous) => ({
      ...previous,
      spec: options.spec,
      action: options.action,
      policies: options.policies,
    }));
    return 'updated';
  }
}

type Duration = string | number;

/** A duration as milliseconds: the server describes durations in ms, the code writes '2 minutes'. */
function durationMs(value: Duration | undefined): number | undefined {
  return value === undefined ? undefined : typeof value === 'number' ? value : parseApprovalTimeoutMs(value);
}

/** A calendar field as text: the code's loose form (6, or {start, end}) and the server's ranges read alike. */
function rangesText(value: unknown): string {
  const list: unknown[] = Array.isArray(value) ? value : [value];
  return list
    .map((range) => {
      if (typeof range !== 'object' || range === null) return String(range);
      const { start, end = start, step = 1 } = range as { start: unknown; end?: unknown; step?: number };
      return `${String(start)}${end === start ? '' : `-${String(end)}`}${step === 1 ? '' : `/${step}`}`;
    })
    .join(',');
}

function retryText(retry: RetryPolicy | undefined): string {
  if (!retry) return 'none';
  return JSON.stringify({
    initialIntervalMs: durationMs(retry.initialInterval),
    backoffCoefficient: retry.backoffCoefficient,
    maximumAttempts: retry.maximumAttempts,
    maximumIntervalMs: durationMs(retry.maximumInterval),
    nonRetryableErrorTypes: retry.nonRetryableErrorTypes ?? [],
  });
}

/**
 * How a live schedule differs from the code's options, one line per field;
 * empty when they agree. Compared: the action's workflow, task queue, input
 * (unless `input: false`) and retry policy; the overlap and catch-up
 * policies; the time zone and the calendar fields the code sets (the server
 * fills the others in).
 *
 * Why (recurring error: a deploy step skipped): restarting the worker never
 * touches the server-side schedule, so a change to it reaches production only
 * through `pnpm schedule:upsert`, a step deploys have skipped (PR #63; PR
 * #67's retry policy would have reached no live schedule).
 */
export function scheduleDrift(
  live: ScheduleDescription,
  want: ScheduleOptions,
  options: { input?: boolean } = {},
): string[] {
  const drift: string[] = [];
  const compare = (what: string, liveValue: string, codeValue: string) => {
    if (liveValue !== codeValue) drift.push(`${what}: live ${liveValue}, code ${codeValue}`);
  };
  const json = (value: unknown) => JSON.stringify(value ?? null);
  const { action } = live;
  if (action.type !== 'startWorkflow' || want.action.type !== 'startWorkflow') {
    return [`action: live ${action.type}, code ${want.action.type}`];
  }
  const wantType = want.action.workflowType;
  compare('workflow', action.workflowType, typeof wantType === 'string' ? wantType : wantType.name);
  compare('task queue', action.taskQueue, want.action.taskQueue);
  if (options.input !== false) compare('input', json(action.args), json(want.action.args));
  compare('retry policy', retryText(action.retry), retryText(want.action.retry));
  compare('overlap', String(live.policies.overlap), String(want.policies?.overlap ?? ScheduleOverlapPolicy.SKIP));
  compare(
    'catch-up window (ms)',
    String(durationMs(live.policies.catchupWindow)),
    String(durationMs(want.policies?.catchupWindow) ?? 365 * 24 * 60 * 60 * 1000),
  );
  compare('time zone', live.spec.timezone ?? 'UTC', want.spec.timezone ?? 'UTC');
  const liveCalendars = live.spec.calendars ?? [];
  const wantCalendars = want.spec.calendars ?? [];
  if (liveCalendars.length !== wantCalendars.length) {
    compare('calendars', String(liveCalendars.length), String(wantCalendars.length));
  } else {
    wantCalendars.forEach((calendar, i) => {
      const liveCalendar: Record<string, unknown> = { ...liveCalendars[i] };
      for (const [field, value] of Object.entries(calendar)) {
        if (field === 'comment') continue;
        compare(`calendar ${field}`, rangesText(liveCalendar[field]), rangesText(value));
      }
    });
  }
  return drift;
}

/**
 * Where the live schedules differ from the code: what `pnpm schedule:upsert`
 * would change. Only differences: a paused or missing daily schedule is
 * already a fault in pnpm status and the morning check. The weekly show's
 * languages come from the environment of whoever upserted it, so its input
 * is not compared.
 */
export async function liveScheduleDrift(schedule: ScheduleClient): Promise<string[]> {
  const drift: string[] = [];
  const compared: [string, ScheduleOptions, { input?: boolean }][] = [
    [DAILY_SCHEDULE_ID, dailyEditionScheduleOptions(), {}],
    [WEEKLY_EPISODE_SCHEDULE_ID, weeklyEpisodeScheduleOptions(DEFAULT_WEEKLY_PODCAST_LANGUAGES), { input: false }],
  ];
  for (const [id, want, options] of compared) {
    try {
      const live = await schedule.getHandle(id).describe();
      drift.push(...scheduleDrift(live, want, options).map((d) => `${id} ${d}`));
    } catch (err) {
      if (!(err instanceof ScheduleNotFoundError)) throw err;
    }
  }
  return drift;
}

/** One warning for schedule drift, with the fix; undefined when there is none. */
export function scheduleDriftWarning(drift: readonly string[]): string | undefined {
  if (drift.length === 0) return undefined;
  return `The live Temporal schedules differ from the code (${drift.join('; ')}). Run pnpm schedule:upsert to apply the code's schedules.`;
}

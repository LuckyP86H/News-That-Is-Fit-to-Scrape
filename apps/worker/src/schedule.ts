// The daily edition Schedule (plan Section 5, Step 6): every morning at
// 06:30 America/Toronto, start `dailyEditionWorkflow` with no edition date —
// the workflow dates itself from the schedule's scheduled start time, so a
// run the Mac slept through still editions the morning it was scheduled for.
import { DAILY_EDITION_SCHEDULE_ID, PODCAST_LANGUAGES, type PodcastLanguage } from '@newsroom/core';
import {
  ScheduleAlreadyRunning,
  type ScheduleClient,
  type ScheduleOptions,
  ScheduleOverlapPolicy,
} from '@temporalio/client';
import { TASK_QUEUE } from './queues.ts';

/** The daily schedule's ID; the value lives in @newsroom/core because the console resolves this schedule's runs by it. */
export const DAILY_SCHEDULE_ID = DAILY_EDITION_SCHEDULE_ID;

/** The edition's time zone (the same default the activities use). */
export const EDITION_TIME_ZONE = 'America/Toronto';

/**
 * The shipped daily schedule spec. Kept pure (no client, no I/O) so tests can
 * pin the plan's choices: 06:30 in America/Toronto, overlap SKIP, and a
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
      calendars: [{ hour: 6, minute: 30 }],
      timezone: EDITION_TIME_ZONE,
    },
    action: {
      type: 'startWorkflow',
      workflowType: 'dailyEditionWorkflow',
      taskQueue: TASK_QUEUE,
      args: [{ approval: 'auto', ...(podcastLanguages.length > 0 ? { podcastLanguages: [...podcastLanguages] } : {}) }],
    },
    policies: {
      overlap: ScheduleOverlapPolicy.SKIP,
      catchupWindow: '12 hours',
    },
  };
}

/**
 * The podcast languages asked for in NEWSROOM_PODCAST_LANGUAGES ("en", "zh" or
 * "en,zh"). None unless asked: a language is enabled only after the owner has
 * passed it at the listening audition.
 */
export function podcastLanguagesFromEnv(value: string | undefined): PodcastLanguage[] {
  const asked = (value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  for (const language of asked) {
    if (!(PODCAST_LANGUAGES as readonly string[]).includes(language)) {
      throw new Error(
        `NEWSROOM_PODCAST_LANGUAGES: unknown language "${language}" (expected ${PODCAST_LANGUAGES.join(', ')})`,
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

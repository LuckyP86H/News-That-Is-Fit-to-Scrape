// The daily schedule's own record of a date's run (server-side only), for when
// the visibility search in findEditionRun (./temporal.ts) has not caught up.
import { DAILY_EDITION_SCHEDULE_ID, type EditionDate, editionDateForInstant } from '@newsroom/core';
import {
  type Client,
  type ScheduleDescription,
  ScheduleNotFoundError,
  WorkflowNotFoundError,
} from '@temporalio/client';

/**
 * The workflow ID of the daily schedule's latest firing whose slot falls on a
 * date, while that run still exists. Visibility indexes a run a moment after
 * the schedule starts it (a catch-up right after the Mac wakes), so the
 * search can miss a run the schedule has already started; the schedule's
 * recent actions name it at once. Without this the panel offers "Run now" for
 * that moment and startEdition's backstop starts a duplicate run. Mirrors the
 * worker's fallback (apps/worker/src/edition-runs.ts, fed by dailyStatus).
 * Undefined when there is no schedule, no firing for the date, or the run has
 * expired; the latest firing wins, since a manual `temporal schedule trigger`
 * after a failed morning adds a second one that day.
 */
export async function scheduledRunFromSchedule(
  client: Pick<Client, 'schedule' | 'workflow'>,
  editionDate: EditionDate,
  timeZone: string,
): Promise<string | undefined> {
  let schedule: ScheduleDescription;
  try {
    schedule = await client.schedule.getHandle(DAILY_EDITION_SCHEDULE_ID).describe();
  } catch (err) {
    if (err instanceof ScheduleNotFoundError) return undefined;
    throw err;
  }
  const workflowId = schedule.info.recentActions.findLast(
    (a) => editionDateForInstant(a.scheduledAt, timeZone) === editionDate,
  )?.action.workflow.workflowId;
  if (!workflowId) return undefined;
  try {
    await client.workflow.getHandle(workflowId).describe();
    return workflowId;
  } catch (err) {
    if (err instanceof WorkflowNotFoundError) return undefined;
    throw err;
  }
}

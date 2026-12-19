// Schedule upsert against a real server (plan Step 9 prep).
//
// `schedule.test.ts` pins the schedule's spec as pure data, and Step 6's
// build proved the upsert live by hand — but nothing in the suite exercises
// `upsertDailyEditionSchedule` itself: create, then update-in-place. Step 9's
// exit depends on one specific behaviour of that update path: after it runs,
// the schedule must be UNPAUSED. On exit day (plan Step 9, Option A item 3)
// the local schedule may still be paused from the Step 7 cutover, and
// `pnpm schedule:upsert` is the documented way back — if the update path
// ever stopped unpausing, the newsroom would silently stop producing
// editions after the return to local and no test would notice. This test
// pins the full sequence in miniature: upsert (created) → pause, as the
// Cloud schedule is paused on exit day and as the local one was at cutover
// → upsert again (updated) → the schedule is running again.
//
// What the pin does and doesn't cover, checked by mutation during the
// Step 9 prep: deleting the explicit `state: { paused: false }` from the
// update in `src/schedule.ts` does NOT fail this test — the SDK encodes an
// omitted state as `paused: undefined`, which the server's update applies
// as false, so an update through this path unpauses either way today. The
// test therefore guards the observable behaviour the exit depends on (and
// would catch a switch to a patch-style update, or a server/SDK change in
// update semantics), not that one line. The line stays: it makes the
// intent explicit at the call site.
//
// It runs on `createLocal()` (the real dev server), not
// `createTimeSkipping()`: schedules are real-server machinery, the same
// reason `scheduled-edition.test.ts` uses `createLocal` (the plan's Step 1
// lesson). No worker runs here, so the schedule never fires — the test is
// about schedule state, not editions. Which server the client connects to is
// the caller's profile choice (`profile.test.ts` pins that resolution); this
// test pins what the upsert does once connected, on whichever profile —
// `cloud` on Step 7's cutover day, `local` on Step 9's exit day.
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  DAILY_SCHEDULE_ID,
  dailyEditionScheduleOptions,
  EDITION_TIME_ZONE,
  liveScheduleDrift,
  upsertDailyEditionSchedule,
  upsertWeeklyEpisodeSchedule,
  WEEKLY_EPISODE_SCHEDULE_ID,
} from '../src/schedule.ts';

function torontoParts(instant: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: EDITION_TIME_ZONE,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { weekday: get('weekday'), hour: get('hour'), minute: get('minute') };
}

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createLocal();
});
afterAll(async () => {
  await env?.teardown();
});

describe('upsertDailyEditionSchedule (Step 9 prep)', () => {
  test('create, pause, re-upsert: the second upsert updates and unpauses', async () => {
    const handle = env.client.schedule.getHandle(DAILY_SCHEDULE_ID);
    try {
      expect(await upsertDailyEditionSchedule(env.client.schedule)).toBe('created');
      let description = await handle.describe();
      expect(description.state.paused).toBe(false);
      expect(description.info.nextActionTimes.length).toBeGreaterThan(0);
      for (const next of description.info.nextActionTimes) {
        const { weekday, hour, minute } = torontoParts(next);
        expect(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']).toContain(weekday);
        expect(`${hour}:${minute}`).toBe('06:30');
      }

      // The paused state both Step 9 transitions start from: the Cloud
      // schedule is paused before the namespace is drained (Option A
      // item 1), and the local schedule was paused at the Step 7 cutover.
      await handle.pause('Step 9 prep test: paused, as on exit day');
      description = await handle.describe();
      expect(description.state.paused).toBe(true);

      expect(await upsertDailyEditionSchedule(env.client.schedule)).toBe('updated');
      description = await handle.describe();
      expect(description.state.paused).toBe(false);
      expect(description.info.nextActionTimes.length).toBeGreaterThan(0);
    } finally {
      await handle.delete().catch(() => undefined);
    }
  });
});

describe('upsertWeeklyEpisodeSchedule (plan Next 3)', () => {
  test('create, pause, re-upsert: the update keeps it paused, because pausing is the podcast off switch', async () => {
    const handle = env.client.schedule.getHandle(WEEKLY_EPISODE_SCHEDULE_ID);
    try {
      expect(await upsertWeeklyEpisodeSchedule(env.client.schedule, ['en'])).toBe('created');
      const created = await handle.describe();
      expect(created.info.nextActionTimes.length).toBeGreaterThan(0);
      for (const next of created.info.nextActionTimes) {
        const { weekday, hour, minute } = torontoParts(next);
        expect(weekday).toBe('Sat');
        expect(`${hour}:${minute}`).toBe('08:00');
      }
      await handle.pause('podcasts off');
      expect(await upsertWeeklyEpisodeSchedule(env.client.schedule, ['en', 'zh'])).toBe('updated');
      const description = await handle.describe();
      expect(description.state.paused).toBe(true);
      expect(description.action).toMatchObject({
        workflowType: 'weeklyEpisodeWorkflow',
        args: [{ languages: ['en', 'zh'] }],
      });
    } finally {
      await handle.delete().catch(() => undefined);
    }
  });
});

describe('liveScheduleDrift (recurring: a deploy skipped pnpm schedule:upsert)', () => {
  test('(PR #67 deploy: a worker restart left the live schedule without its retry policy) drift until the upsert, none after', async () => {
    const handle = env.client.schedule.getHandle(DAILY_SCHEDULE_ID);
    try {
      // No schedule is not drift: pnpm status and the morning check report a missing one.
      expect(await liveScheduleDrift(env.client.schedule)).toEqual([]);
      // The schedule as an older deploy left it: no retry policy (paused or not).
      const options = dailyEditionScheduleOptions();
      await env.client.schedule.create({ ...options, action: { ...options.action, retry: undefined } });
      await handle.pause('left paused at a cutover');
      expect((await liveScheduleDrift(env.client.schedule)).map((d) => d.split(':')[0])).toEqual([
        `${DAILY_SCHEDULE_ID} retry policy`,
      ]);
      await upsertDailyEditionSchedule(env.client.schedule);
      expect(await liveScheduleDrift(env.client.schedule)).toEqual([]);
    } finally {
      await handle.delete().catch(() => undefined);
    }
  });
});

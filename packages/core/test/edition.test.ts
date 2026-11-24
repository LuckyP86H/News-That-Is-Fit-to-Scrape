import { describe, expect, test } from 'vitest';
import {
  DAILY_EDITION_SCHEDULE_ID,
  editionWorkflowId,
  parseEditionDate,
  resolveEditionDate,
  SCHEDULED_BY_ID_ATTRIBUTE,
  SCHEDULED_START_TIME_ATTRIBUTE,
} from '../src/index.ts';

const TORONTO = 'America/Toronto';

describe('edition dates', () => {
  test('builds one workflow ID per date', () => {
    expect(editionWorkflowId(parseEditionDate('2026-11-23'))).toBe('edition-2026-11-23');
  });

  test('rejects malformed and impossible dates', () => {
    expect(() => parseEditionDate('2026-11-23T06:30')).toThrow(/expected YYYY-MM-DD/);
    expect(() => parseEditionDate('2026-02-30')).toThrow(/does not exist/);
  });
});

describe('resolveEditionDate (Step 6)', () => {
  test('the scheduled-start attribute name is the one Temporal sets', () => {
    expect(SCHEDULED_START_TIME_ATTRIBUTE).toBe('TemporalScheduledStartTime');
  });

  test('the scheduled-by attribute and the schedule ID are the ones Temporal sets (PR #17 fix)', () => {
    // The console resolves schedule-started runs by these two values; if
    // either drifts from what the server sets, scheduled runs go invisible
    // again — the bug Lily's PR #17 review found.
    expect(SCHEDULED_BY_ID_ATTRIBUTE).toBe('TemporalScheduledById');
    expect(DAILY_EDITION_SCHEDULE_ID).toBe('daily-edition');
  });

  test('manual: an explicit editionDate wins over the scheduled time and now', () => {
    expect(
      resolveEditionDate({
        explicitDate: '2026-11-21',
        scheduledStartTime: new Date('2026-11-20T11:30:00Z'),
        now: new Date('2026-11-24T15:00:00Z'),
        timeZone: TORONTO,
      }),
    ).toBe('2026-11-21');
  });

  test('scheduled: the 06:30 Toronto slot becomes that Toronto date', () => {
    // 06:30 EST = 11:30 UTC. "Now" is a different day, to prove it is ignored.
    expect(
      resolveEditionDate({
        scheduledStartTime: new Date('2026-11-20T11:30:00Z'),
        now: new Date('2026-11-24T15:00:00Z'),
        timeZone: TORONTO,
      }),
    ).toBe('2026-11-20');
  });

  test('scheduled: a backfilled past slot keeps its past date (ISO string form)', () => {
    // A backfill over a past window starts the workflow *now* but with the
    // past slot as its scheduled time — the edition must carry the past date.
    expect(
      resolveEditionDate({
        scheduledStartTime: '2026-11-18T11:30:00.000Z',
        now: new Date('2026-11-24T15:00:00Z'),
        timeZone: TORONTO,
      }),
    ).toBe('2026-11-18');
  });

  test('scheduled: a slot just after midnight UTC is still the previous Toronto day', () => {
    // 04:30 UTC = 23:30 EST the day before: the Toronto calendar date rules,
    // not the UTC date of the timestamp.
    expect(
      resolveEditionDate({
        scheduledStartTime: new Date('2026-11-20T04:30:00Z'),
        now: new Date('2026-11-24T15:00:00Z'),
        timeZone: TORONTO,
      }),
    ).toBe('2026-11-19');
  });

  test('scheduled: the spring-forward morning still resolves (06:30 EDT = 10:30 UTC)', () => {
    expect(
      resolveEditionDate({
        scheduledStartTime: new Date('2026-03-08T10:30:00Z'),
        now: new Date('2026-03-09T15:00:00Z'),
        timeZone: TORONTO,
      }),
    ).toBe('2026-03-08');
  });

  test('fallback: no explicit date and no scheduled time means today in Toronto', () => {
    // 03:00 UTC is 22:00 EST the previous day.
    expect(resolveEditionDate({ now: new Date('2026-11-24T03:00:00Z'), timeZone: TORONTO })).toBe('2026-11-23');
    expect(resolveEditionDate({ now: new Date('2026-11-24T15:00:00Z'), timeZone: TORONTO })).toBe('2026-11-24');
  });

  test('fallback: an unparseable scheduled time falls back to today instead of failing the edition', () => {
    expect(
      resolveEditionDate({
        scheduledStartTime: 'not-a-time',
        now: new Date('2026-11-24T15:00:00Z'),
        timeZone: TORONTO,
      }),
    ).toBe('2026-11-24');
  });
});

// dailyStatus (plan Next 4): what each day made, missed or failed, from an
// in-memory database with synthetic rows and a fake Temporal lookup.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  type Db,
  dailyStatus,
  type EditionRunFacts,
  type EpisodeRunFacts,
  editionDateOfCall,
  groupDrops,
  monthSpend,
  openDb,
  openDbReadOnly,
  type RunLookup,
  type ScheduleFacts,
  schema,
} from '../src/db/index.ts';
import { type EditionDate, parseEditionDate } from '../src/index.ts';

const TZ = 'America/Toronto';
const d = (value: string): EditionDate => parseEditionDate(value);
const PRICES = {
  'hosted-model': { usdPerMillionInput: 1, usdPerMillionOutput: 10 },
  'local-model': { usdPerMillionInput: 0, usdPerMillionOutput: 0 },
};

function story(db: Db, id: number, date: string, summarized: boolean) {
  db.insert(schema.stories)
    .values({ id, editionDate: date, headline: `Synthetic story ${id}` })
    .run();
  if (!summarized) return;
  db.insert(schema.summaries)
    .values({
      storyId: id,
      promptVersion: 'v3',
      headlineEn: `Headline ${id}`,
      summaryEn: 'A synthetic summary.',
      headlineZh: `标题 ${id}`,
      summaryZh: '合成摘要。',
      model: 'local-model',
    })
    .run();
}

function call(
  db: Db,
  values: {
    storyId?: number;
    workflowId?: string;
    model?: string;
    ok?: boolean;
    inputTokens?: number;
    outputTokens?: number;
    createdAt: string;
    purpose?: string;
  },
) {
  db.insert(schema.llmCalls)
    .values({ purpose: 'summarize', model: 'local-model', ms: 10, ok: true, ...values })
    .run();
}

function edition(db: Db, date: string, status: 'draft' | 'published' | 'rejected', storyCount = 0, reason?: string) {
  db.insert(schema.editions)
    .values({ date, status, storyCount, ...(reason ? { rejectionReason: reason } : {}) })
    .run();
}

/** A fake Temporal: per-date answers, plus a schedule. */
function lookup(answers: {
  schedule?: ScheduleFacts;
  editions?: Record<string, EditionRunFacts>;
  episodes?: Record<string, EpisodeRunFacts>;
  fail?: Error;
}): RunLookup {
  return {
    editionRun: async (date) => {
      if (answers.fail) throw answers.fail;
      return answers.editions?.[date];
    },
    episodeRun: async (date, language) => answers.episodes?.[`${date}-${language}`],
    schedule: async () => {
      if (answers.fail) throw answers.fail;
      return answers.schedule;
    },
  };
}

function schedule(overrides: Partial<ScheduleFacts> = {}): ScheduleFacts {
  return {
    paused: false,
    createdAt: new Date('2026-11-21T05:00:00Z'), // midnight, 11-21, in Toronto
    recentActions: [],
    nextActionTimes: [new Date('2026-11-27T11:30:00Z')],
    missedCatchupWindow: 0,
    skippedOverlap: 0,
    ...overrides,
  };
}

describe('dailyStatus from the database alone', () => {
  const db = openDb(':memory:');
  edition(db, '2026-11-26', 'published', 2);
  story(db, 1, '2026-11-26', true);
  story(db, 2, '2026-11-26', true);
  story(db, 3, '2026-11-26', false); // the checker answered last: its summary was rejected
  story(db, 4, '2026-11-26', false); // the last summarize errored
  call(db, { storyId: 1, createdAt: '2026-11-26T11:40:00.000Z', inputTokens: 900, outputTokens: 90 });
  call(db, { storyId: 3, createdAt: '2026-11-26T11:41:00.000Z' });
  call(db, { storyId: 3, purpose: 'check', createdAt: '2026-11-26T11:42:00.000Z' });
  call(db, { storyId: 4, createdAt: '2026-11-26T11:43:00.000Z' });
  call(db, { storyId: 4, ok: false, createdAt: '2026-11-26T11:44:00.000Z' });
  // Hosted script calls are dated by their episode's workflow ID: $1 in + $1 out.
  call(db, {
    workflowId: 'episode-2026-11-26-en',
    model: 'hosted-model',
    inputTokens: 1_000_000,
    outputTokens: 100_000,
    createdAt: '2026-11-26T12:00:00.000Z',
  });
  // A model with no price shows up as unpriced tokens, by the scheduled run's slot.
  call(db, {
    workflowId: 'daily-edition-workflow-2026-11-26T11:30:00Z',
    model: 'mystery-model',
    inputTokens: 400,
    outputTokens: 100,
    createdAt: '2026-11-26T11:31:00.000Z',
  });
  db.insert(schema.episodes)
    .values([
      { date: '2026-11-26', language: 'en', status: 'ready', costUsd: 0.2 },
      { date: '2026-11-26', language: 'zh', status: 'failed', reason: 'ScriptCheckFailed: a synthetic reason' },
    ])
    .run();
  for (const costUsd of [0.15, 0.05]) {
    db.insert(schema.ttsCalls)
      .values({
        date: '2026-11-26',
        language: 'en',
        provider: 'fake',
        model: 'fake-voice',
        unit: 'audio-tokens',
        amount: 1,
        costUsd,
        ms: 5,
        ok: true,
      })
      .run();
  }
  edition(db, '2026-11-25', 'rejected', 0, 'Rejected from the console');
  story(db, 5, '2026-11-25', true);
  // A story of 11-25 re-summarized a day later still counts for 11-25.
  call(db, { storyId: 5, model: 'hosted-model', outputTokens: 100_000, createdAt: '2026-11-26T09:00:00.000Z' });
  edition(db, '2026-11-24', 'draft');
  story(db, 6, '2026-11-24', true);

  test('one day per date, newest first, with editions, drops, podcasts and spend', async () => {
    const report = await dailyStatus({ db, from: d('2026-11-23'), to: d('2026-11-26'), timeZone: TZ, prices: PRICES });
    expect(report.temporalAsked).toBe(false);
    expect(report.days.map((day) => day.date)).toEqual(['2026-11-26', '2026-11-25', '2026-11-24', '2026-11-23']);
    const [today, rejected, draft, empty] = report.days;

    expect(today?.edition).toEqual({ kind: 'published', stories: 2, clustered: 4 });
    expect(today?.drops).toEqual([
      { reason: 'failed', storyIds: [4] },
      { reason: 'summary-check-failed', storyIds: [3] },
    ]);
    expect(today?.podcasts).toEqual({
      en: { kind: 'ready' },
      zh: { kind: 'failed', reason: 'ScriptCheckFailed: a synthetic reason' },
    });
    expect(today?.spend.textUsd).toBeCloseTo(2, 9);
    expect(today?.spend.speechUsd).toBeCloseTo(0.2, 9);
    expect(today?.spend.unpriced).toEqual([{ model: 'mystery-model', tokens: 500 }]);

    expect(rejected?.edition).toEqual({ kind: 'rejected', reason: 'Rejected from the console', clustered: 1 });
    expect(rejected?.spend.textUsd).toBeCloseTo(1, 9);
    expect(draft?.edition).toEqual({ kind: 'draft', clustered: 1 });
    expect(empty?.edition).toEqual({ kind: 'no-run', why: 'temporal-unavailable' });
    expect(empty?.drops).toEqual([]);
    expect(empty?.spend).toEqual({ textUsd: 0, speechUsd: 0, unpriced: [] });
  });
});

describe('dailyStatus with Temporal', () => {
  test('fills in what only Temporal knows: failures, expired runs, late starts, and why nothing ran', async () => {
    const db = openDb(':memory:');
    edition(db, '2026-11-25', 'published', 1);
    story(db, 8, '2026-11-25', true);
    story(db, 9, '2026-11-25', false);
    call(db, { storyId: 9, purpose: 'check', createdAt: '2026-11-25T11:50:00.000Z' }); // inference would say the check
    db.insert(schema.episodes)
      .values({ date: '2026-11-25', language: 'en', status: 'failed', reason: 'an earlier attempt' })
      .run();
    const runs = lookup({
      schedule: schedule({
        recentActions: [
          {
            scheduledAt: new Date('2026-11-22T11:30:00Z'),
            takenAt: new Date('2026-11-22T11:30:02Z'),
            workflowId: 'daily-edition-workflow-2026-11-22T11:30:00Z',
          },
          {
            scheduledAt: new Date('2026-11-24T11:30:00Z'),
            takenAt: new Date('2026-11-24T15:12:00Z'),
            workflowId: 'daily-edition-workflow-2026-11-24T11:30:00Z',
          },
          {
            scheduledAt: new Date('2026-11-25T11:30:00Z'),
            takenAt: new Date('2026-11-25T11:30:01Z'),
            workflowId: 'daily-edition-workflow-2026-11-25T11:30:00Z',
          },
        ],
        nextActionTimes: [new Date('2026-11-26T11:30:00Z'), new Date('2026-11-27T11:30:00Z')],
      }),
      editions: {
        '2026-11-25': {
          state: 'completed',
          workflowId: 'daily-edition-workflow-2026-11-25T11:30:00Z',
          source: 'scheduled',
          result: {
            editionDate: '2026-11-25',
            stage: 'published',
            missingSources: [],
            storiesDone: 1,
            storiesTotal: 2,
            storyCount: 1,
            droppedStories: [{ storyId: 9, reason: 'failed' }],
            exportStatus: 'failed',
          },
        },
        '2026-11-24': {
          state: 'ended',
          workflowId: 'daily-edition-workflow-2026-11-24T11:30:00Z',
          source: 'scheduled',
          status: 'FAILED',
          message: 'a synthetic failure',
        },
      },
      episodes: { '2026-11-25-en': { state: 'running' } },
    });

    const report = await dailyStatus({
      db,
      from: d('2026-11-20'),
      to: d('2026-11-26'),
      timeZone: TZ,
      prices: PRICES,
      runs,
      now: new Date('2026-11-26T11:00:00Z'),
    });
    const byDate = Object.fromEntries(report.days.map((day) => [day.date, day]));
    expect(report.temporalError).toBeUndefined();
    expect(byDate['2026-11-26']?.edition).toEqual({ kind: 'no-run', why: 'not-due' });
    // The run's own drop list beats the inference, and its export status shows.
    expect(byDate['2026-11-25']?.edition).toEqual({
      kind: 'published',
      stories: 1,
      clustered: 2,
      exportStatus: 'failed',
    });
    expect(byDate['2026-11-25']?.drops).toEqual([{ reason: 'failed', storyIds: [9] }]);
    // A rerun of a failed episode is running under the same workflow ID.
    expect(byDate['2026-11-25']?.podcasts.en).toEqual({ kind: 'running' });
    expect(byDate['2026-11-24']?.edition).toEqual({ kind: 'failed', status: 'FAILED', message: 'a synthetic failure' });
    expect(byDate['2026-11-24']?.lateStart).toEqual({
      scheduledAt: new Date('2026-11-24T11:30:00Z'),
      takenAt: new Date('2026-11-24T15:12:00Z'),
    });
    expect(byDate['2026-11-23']?.edition).toEqual({ kind: 'no-run', why: 'not-started' });
    // The schedule fired, there is no edition, and the run has expired from Temporal.
    expect(byDate['2026-11-22']?.edition).toEqual({ kind: 'failed' });
    expect(byDate['2026-11-22']?.run).toEqual({
      source: 'scheduled',
      workflowId: 'daily-edition-workflow-2026-11-22T11:30:00Z',
    });
    expect(byDate['2026-11-22']?.lateStart).toBeUndefined();
    expect(byDate['2026-11-21']?.edition).toEqual({ kind: 'no-run', why: 'before-schedule' });
    expect(byDate['2026-11-20']?.edition).toEqual({ kind: 'no-run', why: 'before-schedule' });
  });

  test('a running edition shows its progress and its drops so far', async () => {
    const db = openDb(':memory:');
    story(db, 1, '2026-11-26', false);
    story(db, 2, '2026-11-26', false); // not summarized yet: not a drop while the run goes on
    const runs = lookup({
      schedule: schedule(),
      editions: {
        '2026-11-26': {
          state: 'running',
          workflowId: 'edition-2026-11-26',
          source: 'manual',
          progress: {
            editionDate: '2026-11-26',
            stage: 'summarizing',
            missingSources: [],
            storiesDone: 0,
            storiesTotal: 2,
            droppedStories: [{ storyId: 1, reason: 'summary-check-failed' }],
          },
        },
      },
    });
    const [day] = (
      await dailyStatus({ db, from: d('2026-11-26'), to: d('2026-11-26'), timeZone: TZ, prices: {}, runs })
    ).days;
    expect(day?.edition).toEqual({
      kind: 'running',
      progress: { stage: 'summarizing', storiesDone: 0, storiesTotal: 2 },
    });
    expect(day?.drops).toEqual([{ reason: 'summary-check-failed', storyIds: [1] }]);
    expect(day?.run).toEqual({ source: 'manual', workflowId: 'edition-2026-11-26' });
  });

  test('(2026-12-29 story-520) a story story:backfill added after the run is no longer listed as dropped', async () => {
    const db = openDb(':memory:');
    story(db, 1, '2026-11-26', false);
    story(db, 2, '2026-11-26', true); // dropped by the run, summarized later by story:backfill
    const runs = lookup({
      schedule: schedule(),
      editions: {
        '2026-11-26': {
          state: 'running',
          workflowId: 'edition-2026-11-26',
          source: 'manual',
          progress: {
            editionDate: '2026-11-26',
            stage: 'summarizing',
            missingSources: [],
            storiesDone: 0,
            storiesTotal: 2,
            droppedStories: [
              { storyId: 1, reason: 'summary-check-failed' },
              { storyId: 2, reason: 'summary-check-failed' },
            ],
          },
        },
      },
    });
    const [day] = (
      await dailyStatus({ db, from: d('2026-11-26'), to: d('2026-11-26'), timeZone: TZ, prices: {}, runs })
    ).days;
    expect(day?.drops).toEqual([{ reason: 'summary-check-failed', storyIds: [1] }]);
  });

  test('a paused schedule explains a day without a run', async () => {
    const db = openDb(':memory:');
    const runs = lookup({ schedule: schedule({ paused: true, nextActionTimes: [] }) });
    const [day] = (
      await dailyStatus({ db, from: d('2026-11-25'), to: d('2026-11-25'), timeZone: TZ, prices: {}, runs })
    ).days;
    expect(day?.edition).toEqual({ kind: 'no-run', why: 'paused' });
  });

  test('weekends without an edition report not-scheduled instead of not-started', async () => {
    const db = openDb(':memory:');
    const runs = lookup({
      schedule: schedule({
        createdAt: new Date('2026-11-23T05:51:00Z'),
        nextActionTimes: [new Date('2026-11-30T11:30:00Z')],
      }),
    });
    // 2026-11-28 is Saturday, 2026-11-29 is Sunday.
    const report = await dailyStatus({
      db,
      from: d('2026-11-28'),
      to: d('2026-11-29'),
      timeZone: TZ,
      prices: {},
      runs,
    });
    expect(report.days.map((day) => day.edition)).toEqual([
      { kind: 'no-run', why: 'not-scheduled' },
      { kind: 'no-run', why: 'not-scheduled' },
    ]);
  });

  test('when Temporal fails, the report keeps going on the database alone', async () => {
    const db = openDb(':memory:');
    edition(db, '2026-11-25', 'published', 1);
    story(db, 1, '2026-11-25', true);
    const runs = lookup({ fail: new Error('connection refused', { cause: new Error('the deepest reason') }) });
    const report = await dailyStatus({
      db,
      from: d('2026-11-24'),
      to: d('2026-11-25'),
      timeZone: TZ,
      prices: {},
      runs,
    });
    expect(report.temporalError).toBe('the deepest reason');
    expect(report.days.map((day) => day.edition)).toEqual([
      { kind: 'published', stories: 1, clustered: 1 },
      { kind: 'no-run', why: 'temporal-unavailable' },
    ]);
  });

  test('an overdue slot still sitting in nextActionTimes right after wake reports overdue, not not-due (2026-12-15)', async () => {
    const db = openDb(':memory:');
    const seenFallbacks: (string | undefined)[] = [];
    const base = lookup({
      schedule: schedule({
        createdAt: new Date('2026-11-23T05:51:00Z'),
        recentActions: [
          {
            scheduledAt: new Date('2026-11-25T11:30:00Z'),
            takenAt: new Date('2026-11-25T11:30:01Z'),
            workflowId: 'daily-edition-workflow-2026-11-25T11:30:00Z',
          },
        ],
        nextActionTimes: [new Date('2026-11-26T11:30:00Z')],
      }),
    });
    const runs = {
      ...base,
      editionRun: async (date: Parameters<typeof base.editionRun>[0], fallbackId?: string) => {
        seenFallbacks.push(fallbackId);
        return base.editionRun(date, fallbackId);
      },
    };
    // 13:01 UTC (08:01 EST) is 91 minutes past the 11:30 UTC (06:30 EST) slot.
    const [overdue] = (
      await dailyStatus({
        db,
        from: d('2026-11-26'),
        to: d('2026-11-26'),
        timeZone: TZ,
        prices: {},
        runs,
        now: new Date('2026-11-26T13:01:16Z'),
      })
    ).days;
    expect(overdue?.edition).toEqual({ kind: 'no-run', why: 'overdue' });

    // For a date whose recentAction exists, dailyStatus forwards its workflowId to bypass visibility lag.
    await dailyStatus({
      db,
      from: d('2026-11-25'),
      to: d('2026-11-25'),
      timeZone: TZ,
      prices: {},
      runs,
      now: new Date('2026-11-26T13:01:16Z'),
    });
    expect(seenFallbacks).toEqual([undefined, 'daily-edition-workflow-2026-11-25T11:30:00Z']);
  });

  test('a slot the scheduler has processed without starting a run is not-started, not overdue', async () => {
    const db = openDb(':memory:');
    // The Mac slept past the 12-hour catch-up window: the slot left nextActionTimes, no firing was recorded.
    const runs = lookup({
      schedule: schedule({
        recentActions: [
          {
            scheduledAt: new Date('2026-11-25T11:30:00Z'),
            takenAt: new Date('2026-11-25T11:30:01Z'),
            workflowId: 'daily-edition-workflow-2026-11-25T11:30:00Z',
          },
        ],
        nextActionTimes: [new Date('2026-11-27T11:30:00Z')],
        missedCatchupWindow: 1,
      }),
    });
    const [day] = (
      await dailyStatus({
        db,
        from: d('2026-11-26'),
        to: d('2026-11-26'),
        timeZone: TZ,
        prices: {},
        runs,
        now: new Date('2026-11-27T00:30:00Z'),
      })
    ).days;
    expect(day?.edition).toEqual({ kind: 'no-run', why: 'not-started' });
  });

  test('noRunReason changes only for an overdue slot: every other case keeps the reason it had before PR #66', async () => {
    // The pre-PR #66 rules, verbatim, as the oracle.
    const before = (date: string, s: ScheduleFacts): string => {
      const dateOf = (t: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(t);
      if (s.nextActionTimes.some((t) => dateOf(t) === date)) return 'not-due';
      if (date <= dateOf(s.createdAt)) return 'before-schedule';
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      if (weekday === 0 || weekday === 6) return 'not-scheduled';
      if (s.paused) return 'paused';
      const oldest = s.recentActions[0];
      if (oldest && dateOf(oldest.scheduledAt) < date) return 'not-started';
      if (s.recentActions.length === 0) return 'not-started';
      return 'unknown';
    };
    const db = openDb(':memory:');
    const firing = (date: string) => ({
      scheduledAt: new Date(`${date}T11:30:00Z`),
      takenAt: new Date(`${date}T11:30:01Z`),
      workflowId: `daily-edition-workflow-${date}T11:30:00Z`,
    });
    let compared = 0;
    for (const date of ['2026-12-15', '2026-12-19']) {
      for (const paused of [false, true]) {
        for (const createdAt of [
          '2026-12-01T05:00:00Z',
          `${date}T10:00:00Z`, // that morning, before the 06:30 slot
          `${date}T13:00:00Z`, // that morning, after the slot
          '2026-12-20T15:00:00Z',
        ]) {
          for (const listed of ['none', 'future', 'overdue'] as const) {
            for (const recent of [[], [firing('2026-12-10')], [firing('2026-12-21')]]) {
              const s = schedule({
                paused,
                createdAt: new Date(createdAt),
                recentActions: recent,
                nextActionTimes:
                  listed === 'none' ? [new Date('2026-12-22T11:30:00Z')] : [new Date(`${date}T11:30:00Z`)],
              });
              const now = new Date(listed === 'future' ? `${date}T10:00:00Z` : `${date}T13:01:16Z`);
              const [day] = (
                await dailyStatus({
                  db,
                  from: d(date),
                  to: d(date),
                  timeZone: TZ,
                  prices: {},
                  runs: lookup({ schedule: s }),
                  now,
                })
              ).days;
              const old = before(date, s);
              const expected =
                listed !== 'overdue'
                  ? old
                  : paused
                    ? before(date, { ...s, nextActionTimes: [] }) // paused wins over a slot it will skip
                    : 'overdue';
              expect({ date, paused, createdAt, listed, recent: recent.length, why: day?.edition }).toEqual({
                date,
                paused,
                createdAt,
                listed,
                recent: recent.length,
                why: { kind: 'no-run', why: expected },
              });
              compared++;
            }
          }
        }
      }
    }
    expect(compared).toBe(144);
  });

  test('a published edition whose run is still going has its export pending; once completed the export status shows', async () => {
    const db = openDb(':memory:');
    edition(db, '2026-12-16', 'published', 20);
    const base = { workflowId: 'daily-edition-workflow-2026-12-16T11:30:00Z', source: 'scheduled' as const };
    const status = async (run: EditionRunFacts) =>
      (
        await dailyStatus({
          db,
          from: d('2026-12-16'),
          to: d('2026-12-16'),
          timeZone: TZ,
          prices: {},
          runs: lookup({ schedule: schedule(), editions: { '2026-12-16': run } }),
        })
      ).days[0]?.edition;
    expect(
      await status({
        ...base,
        state: 'running',
        progress: {
          editionDate: '2026-12-16',
          stage: 'published',
          missingSources: [],
          storiesDone: 20,
          storiesTotal: 20,
          droppedStories: [],
        },
      }),
    ).toEqual({ kind: 'published', stories: 20, clustered: 0, exportPending: true });
    expect(
      await status({
        ...base,
        state: 'completed',
        result: {
          editionDate: '2026-12-16',
          stage: 'published',
          missingSources: [],
          storiesDone: 20,
          storiesTotal: 20,
          storyCount: 20,
          droppedStories: [],
          exportStatus: 'failed',
        },
      }),
    ).toEqual({ kind: 'published', stories: 20, clustered: 0, exportStatus: 'failed' });
  });

  test('a second firing the same day (a manual schedule trigger) owns the date: its ID is the fallback and its start the late start', async () => {
    const db = openDb(':memory:');
    const seen: (string | undefined)[] = [];
    const runs = lookup({
      schedule: schedule({
        recentActions: [
          {
            scheduledAt: new Date('2026-12-15T11:30:00Z'),
            takenAt: new Date('2026-12-15T11:30:01Z'),
            workflowId: 'daily-edition-workflow-2026-12-15T11:30:00Z',
          },
          {
            scheduledAt: new Date('2026-12-15T15:00:00Z'),
            takenAt: new Date('2026-12-15T15:20:00Z'),
            workflowId: 'daily-edition-workflow-2026-12-15T15:00:00Z',
          },
        ],
        nextActionTimes: [new Date('2026-12-16T11:30:00Z')],
      }),
    });
    const [day] = (
      await dailyStatus({
        db,
        from: d('2026-12-15'),
        to: d('2026-12-15'),
        timeZone: TZ,
        prices: {},
        runs: {
          ...runs,
          editionRun: async (date, fallbackId) => {
            seen.push(fallbackId);
            return runs.editionRun(date, fallbackId);
          },
        },
      })
    ).days;
    expect(seen).toEqual(['daily-edition-workflow-2026-12-15T15:00:00Z']);
    expect(day?.run).toEqual({ source: 'scheduled', workflowId: 'daily-edition-workflow-2026-12-15T15:00:00Z' });
    expect(day?.lateStart).toEqual({
      scheduledAt: new Date('2026-12-15T15:00:00Z'),
      takenAt: new Date('2026-12-15T15:20:00Z'),
    });
  });
});

describe('which edition date a model call belongs to', () => {
  const at = (createdAt: string, rest: { storyDate?: string; workflowId?: string } = {}) =>
    editionDateOfCall({ storyDate: rest.storyDate ?? null, workflowId: rest.workflowId ?? null, createdAt }, TZ);

  test("its story's date, then the date in its workflow ID, then the day it was made", () => {
    expect(at('2026-11-27T02:00:00Z', { storyDate: '2026-11-25', workflowId: 'story-5' })).toBe('2026-11-25');
    expect(at('2026-11-30T15:00:00Z', { workflowId: 'episode-2026-11-27-zh' })).toBe('2026-11-27');
    expect(at('2026-11-30T15:00:00Z', { workflowId: 'edition-2026-11-28' })).toBe('2026-11-28');
    // A weekly episode counts on its week's last day, not the day it was remade.
    expect(at('2026-12-02T15:00:00Z', { workflowId: 'episode-week-2026-11-28-en' })).toBe('2026-11-28');
    expect(at('2026-11-30T15:00:00Z', { workflowId: 'daily-edition-workflow-2026-11-29T11:30:00Z' })).toBe(
      '2026-11-29',
    );
    // 01:00 UTC on the 30th is still the 29th in Toronto.
    expect(at('2026-11-30T01:00:00Z', { workflowId: 'deep-dive-7' })).toBe('2026-11-29');
  });
});

test('the month so far: text at list prices and speech as the cap counts it, by when each call was made', () => {
  const db = openDb(':memory:');
  call(db, {
    model: 'hosted-model',
    inputTokens: 100_000,
    outputTokens: 10_000,
    createdAt: '2026-12-01T12:00:00.000Z',
  });
  call(db, {
    model: 'hosted-model',
    inputTokens: 100_000,
    outputTokens: 10_000,
    createdAt: '2026-12-02T12:00:00.000Z',
  });
  call(db, { model: 'hosted-model', inputTokens: 900_000, createdAt: '2026-11-30T23:59:00.000Z' }); // last month
  call(db, { model: 'local-model', inputTokens: 5_000, outputTokens: 5_000, createdAt: '2026-12-01T12:00:00.000Z' });
  call(db, { model: 'mystery-model', inputTokens: 300, outputTokens: 200, createdAt: '2026-12-01T12:00:00.000Z' });
  for (const [createdAt, costUsd] of [
    ['2026-12-01T13:00:00.000Z', 0.25],
    ['2026-11-29T13:00:00.000Z', 0.4],
  ] as const) {
    db.insert(schema.ttsCalls)
      .values({
        date: '2026-11-28',
        language: 'en',
        provider: 'fake',
        model: 'fake-voice',
        unit: 'audio-tokens',
        amount: 1,
        costUsd,
        ms: 5,
        ok: true,
        createdAt,
      })
      .run();
  }
  const month = monthSpend(db, new Date('2026-12-02T15:00:00Z'), PRICES);
  expect(month.month).toBe('2026-12');
  // Two hosted calls: (100k × $1 + 10k × $10) / 1M = $0.20 each.
  expect(month.textUsd).toBeCloseTo(0.4, 6);
  expect(month.speechUsd).toBeCloseTo(0.25, 6);
  expect(month.unpriced).toEqual([{ model: 'mystery-model', tokens: 500 }]);
});

test('openDbReadOnly reads an existing database and refuses every write', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'newsroom-status-')), 'newsroom.db');
  const writable = openDb(path);
  edition(writable, '2026-11-25', 'published', 3);
  writable.$client.close();

  const db = openDbReadOnly(path);
  expect(db.select().from(schema.editions).all()).toHaveLength(1);
  expect(() => edition(db, '2026-11-26', 'published')).toThrow(/readonly/);
  db.$client.close();
  expect(() => openDbReadOnly(join(tmpdir(), 'no-such-dir-for-status', 'newsroom.db'))).toThrow();
});

describe('groupDrops (2026-12-29 story-520: the cause of a drop reaches pnpm status)', () => {
  test('each reason group lists its distinct causes, most stories first; rows without one add none', () => {
    expect(
      groupDrops([
        { storyId: 520, reason: 'failed', cause: 'summarizeStory: synthetic outage' },
        { storyId: 7, reason: 'failed', cause: 'summarizeStory: synthetic outage' },
        { storyId: 9, reason: 'failed', cause: 'checkSummary: activity StartToClose timeout' },
        { storyId: 3, reason: 'summary-check-failed' },
      ]),
    ).toEqual([
      {
        reason: 'failed',
        storyIds: [7, 9, 520],
        causes: [
          { cause: 'summarizeStory: synthetic outage', storyIds: [7, 520] },
          { cause: 'checkSummary: activity StartToClose timeout', storyIds: [9] },
        ],
      },
      { reason: 'summary-check-failed', storyIds: [3] },
    ]);
  });
});

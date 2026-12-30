// The panel's "Run now" gate (PR #17 review fix): the button exists only
// for a date nothing has produced or is producing. Lily's finding was the
// panel offering Run now all day for a schedule-produced date — while its
// scheduled run was in progress (state would be 'running', source
// 'scheduled') and after it published (a finished run, or a stored
// 'published' row) — so every state except a truly untouched date must
// refuse here, and `startEdition` backstops the same rule server-side.
import {
  formatPageExcerpts as coreFormatPageExcerpts,
  type DailyEditionResult,
  type EditionProgress,
  wakeWaitText,
} from '@newsroom/core';
import { describe, expect, test } from 'vitest';
import {
  canRunNow,
  droppedStoryReasonLabel,
  editionDateAt,
  failedRunText,
  formatDroppedStories,
  formatDroppedVocabulary,
  formatPageExcerpts,
  formatWakeWait,
  isAttemptPending,
  normalizeDailyEditionResult,
  normalizeEditionProgress,
  type ProgressState,
  refreshKey,
  sentence,
  shouldPoll,
} from '../lib/progress.ts';

const runningScheduled: ProgressState = {
  kind: 'running',
  source: 'scheduled',
  progress: {
    editionDate: '2026-11-24',
    stage: 'summarizing',
    missingSources: [],
    storiesDone: 3,
    storiesTotal: 20,
    droppedStories: [],
  },
};

const finishedScheduled: ProgressState = {
  kind: 'finished',
  source: 'scheduled',
  result: {
    editionDate: '2026-11-24',
    stage: 'published',
    missingSources: [],
    storiesDone: 20,
    storiesTotal: 20,
    droppedStories: [],
    storyCount: 20,
  },
};

describe('canRunNow (PR #17 fix)', () => {
  test('a date with no run and no stored edition can run now', () => {
    expect(canRunNow({ kind: 'not-running' })).toBe(true);
  });

  test('a running scheduled run closes the trap while it is in progress', () => {
    expect(canRunNow(runningScheduled)).toBe(false);
  });

  test('a running manual run cannot be duplicated either', () => {
    expect(canRunNow({ ...runningScheduled, source: 'manual' })).toBe(false);
  });

  test('a finished scheduled run (the date is published) offers no Run now', () => {
    expect(canRunNow(finishedScheduled)).toBe(false);
  });

  test('any stored edition row closes it too: published, draft or rejected', () => {
    for (const editionStatus of ['published', 'draft', 'rejected']) {
      expect(canRunNow({ kind: 'not-running', editionStatus })).toBe(false);
    }
  });

  test('an unreachable Temporal offers no Run now (its start would fail anyway)', () => {
    expect(canRunNow({ kind: 'unreachable', error: 'boom' })).toBe(false);
  });

  test('a failed run that rolled back (no stored edition) unlocks Run now, while a stored edition blocks it', () => {
    expect(canRunNow({ kind: 'failed', status: 'FAILED', error: 'InsufficientStories', source: 'scheduled' })).toBe(
      true,
    );
    expect(
      canRunNow({
        kind: 'failed',
        status: 'FAILED',
        error: 'InsufficientStories',
        source: 'scheduled',
        editionStatus: 'published',
      }),
    ).toBe(false);
  });

  test('a terminated run that left only a draft row unlocks Run now; a rejected row still blocks it (PR #67 review)', () => {
    // Termination runs no rollback: the draft has no run behind it, and a new
    // run re-renders it from the date's stories.
    const terminated = {
      kind: 'failed',
      status: 'TERMINATED',
      error: 'Workflow terminated',
      source: 'manual',
    } as const;
    expect(canRunNow({ ...terminated, editionStatus: 'draft' })).toBe(true);
    expect(canRunNow({ ...terminated, editionStatus: 'rejected' })).toBe(false);
  });

  test('a run waiting out its workflow-retry backoff offers no Run now (its ID is taken by the pending attempt)', () => {
    expect(
      canRunNow({
        kind: 'retrying',
        source: 'scheduled',
        startsAt: '2026-12-17T11:32:00.000Z',
        text: 'retrying: the next attempt starts at 06:32; the last attempt failed',
      }),
    ).toBe(false);
  });

  test('a run no worker answers offers no Run now (the run exists; a second one would be refused)', () => {
    expect(canRunNow({ kind: 'no-worker', source: 'scheduled', error: '1 CANCELLED: Call cancelled' })).toBe(false);
  });
});

describe('failed-run panel line (PR #67 review: only a failed or cancelled run rolls back)', () => {
  test('a terminated or timed-out run says nothing was rolled back', () => {
    expect(failedRunText({ status: 'TERMINATED', error: 'Workflow terminated' })).toMatch(/Nothing was rolled back/);
    expect(failedRunText({ status: 'TIMED_OUT', error: 'Workflow timed out' })).toMatch(/^Run timed out: .*Nothing/);
  });

  test('a failed run shows its failure as is', () => {
    expect(failedRunText({ status: 'FAILED', error: 'Edition 2026-12-17: only 0 of 3 stories passed' })).toBe(
      'Run failed: Edition 2026-12-17: only 0 of 3 stories passed',
    );
  });
});

describe('isAttemptPending (PR #67 review: a progress query during the workflow-retry backoff)', () => {
  test('the gRPC FAILED_PRECONDITION "not scheduled yet" under the client error counts, other errors do not', () => {
    const grpc = Object.assign(new Error('9 FAILED_PRECONDITION: Workflow task is not scheduled yet.'), { code: 9 });
    expect(isAttemptPending(new Error('Failed to query Workflow', { cause: grpc }))).toBe(true);
    const unavailable = Object.assign(new Error('14 UNAVAILABLE: Connection refused'), { code: 14 });
    expect(isAttemptPending(new Error('Failed to query Workflow', { cause: unavailable }))).toBe(false);
    expect(isAttemptPending('Workflow task is not scheduled yet')).toBe(false);
  });
});

describe('dropped-stories panel labels (LEARNING.md proposal 2)', () => {
  test('each reason has a readable label', () => {
    expect(droppedStoryReasonLabel('summary-check-failed')).toBe('summary check failed');
    expect(droppedStoryReasonLabel('failed')).toBe('failed');
  });

  test('formats the list the panel renders, story id + readable reason', () => {
    expect(
      formatDroppedStories([
        { storyId: 2, reason: 'summary-check-failed' },
        { storyId: 13, reason: 'summary-check-failed' },
        { storyId: 19, reason: 'failed' },
      ]),
    ).toBe('story 2 (summary check failed), story 13 (summary check failed), story 19 (failed)');
    expect(formatDroppedStories([])).toBe('');
  });

  test('sorts by storyId for an out-of-order input, without mutating it (fix round, Nit 3)', () => {
    const outOfOrder = [
      { storyId: 19, reason: 'failed' },
      { storyId: 2, reason: 'summary-check-failed' },
      { storyId: 13, reason: 'summary-check-failed' },
    ] as const;
    expect(formatDroppedStories(outOfOrder)).toBe(
      'story 2 (summary check failed), story 13 (summary check failed), story 19 (failed)',
    );
    expect(outOfOrder.map((d) => d.storyId)).toEqual([19, 2, 13]);
  });

  test('(2026-12-29 story-520) with causes, one story per line with why, like edition:report', () => {
    expect(
      formatDroppedStories([
        { storyId: 520, reason: 'failed', cause: 'summarizeStory: AI_APICallError: Synthetic provider error' },
        { storyId: 2, reason: 'summary-check-failed' },
      ]),
    ).toBe(
      'story 2 (summary check failed)\nstory 520 (failed): summarizeStory: AI_APICallError: Synthetic provider error',
    );
  });
});

describe('old-shape payload normalization (fix round, Fix 1: pre-PR runs have no droppedStories key)', () => {
  // A payload exactly as a run executed by pre-PR code returns it: every
  // pre-existing field present, `droppedStories` absent entirely.
  const oldProgress = {
    editionDate: '2026-11-27',
    stage: 'summarizing',
    missingSources: [],
    storiesDone: 3,
    storiesTotal: 20,
  } as unknown as EditionProgress;

  const oldResult = {
    editionDate: '2026-11-27',
    stage: 'published',
    missingSources: [],
    storiesDone: 18,
    storiesTotal: 20,
    storyCount: 18,
  } as unknown as DailyEditionResult;

  test('a progress payload with no droppedStories key normalizes to [] and renders without throwing', () => {
    const normalized = normalizeEditionProgress(oldProgress);
    expect(normalized.droppedStories).toEqual([]);
    expect(normalized.storiesDone).toBe(3);
    expect(() => formatDroppedStories(normalized.droppedStories)).not.toThrow();
    expect(formatDroppedStories(normalized.droppedStories)).toBe('');
  });

  test('a result payload with no droppedStories key normalizes to [] and renders without throwing', () => {
    const normalized = normalizeDailyEditionResult(oldResult);
    expect(normalized.droppedStories).toEqual([]);
    expect(normalized.storyCount).toBe(18);
    expect(() => formatDroppedStories(normalized.droppedStories)).not.toThrow();
  });

  test('a result with no exportStatus key (pre-Step-12 run) normalizes to absent and renders without throwing', () => {
    const normalized = normalizeDailyEditionResult(oldResult);
    expect(normalized.exportStatus).toBeUndefined();
    expect(() => formatDroppedStories(normalized.droppedStories)).not.toThrow();
  });

  test('a result carrying exportStatus keeps it; an unrecognized value drops to absent', () => {
    expect(normalizeDailyEditionResult({ ...oldResult, exportStatus: 'exported' }).exportStatus).toBe('exported');
    expect(normalizeDailyEditionResult({ ...oldResult, exportStatus: 'failed' }).exportStatus).toBe('failed');
    const bogus = { ...oldResult, exportStatus: 'mystery' } as unknown as DailyEditionResult;
    expect(normalizeDailyEditionResult(bogus).exportStatus).toBeUndefined();
  });

  test('a payload that already carries droppedStories is left unchanged', () => {
    const dropped = [{ storyId: 2, reason: 'summary-check-failed' }] as const;
    expect(normalizeEditionProgress({ ...oldProgress, droppedStories: [...dropped] }).droppedStories).toEqual(dropped);
    expect(normalizeDailyEditionResult({ ...oldResult, droppedStories: [...dropped] }).droppedStories).toEqual(dropped);
  });
});

const PAGE_CASES: [Record<string, number>, string][] = [
  [{ enriched: 16, paywall: 1, 'unsupported-host': 1 }, '16 of 18 enriched (1 paywall, 1 unsupported-host)'],
  [{ enriched: 3 }, '3 of 3 enriched'],
  [{ 'no-text': 1, failed: 2, enriched: 0 }, '0 of 3 enriched (2 failed, 1 no-text)'],
];

describe('formatPageExcerpts (pinned to @newsroom/core formatPageExcerpts: same cases)', () => {
  test.each(PAGE_CASES)('%o → %s', (counts, line) => {
    expect(formatPageExcerpts(counts)).toBe(line);
    // Compared against core itself, so the console copy cannot drift while
    // both suites stay green (row 11 of docs/recurring-errors.md).
    expect(formatPageExcerpts(counts)).toBe(coreFormatPageExcerpts(counts));
  });
});

describe('formatWakeWait (mirrors @newsroom/core wakeWaitText)', () => {
  test('a scheduled run waiting at the wake gate, in the edition time zone', () => {
    expect(
      formatWakeWait({
        since: '2026-11-30T11:30:04Z',
        checks: 3,
        last: 'clamshell-sleep',
        deadline: '2026-11-30T23:30:00Z',
      }),
    ).toBe(
      'Waiting for the Mac to wake since 06:30 (lid closed; 3 checks; gives up at 18:30). Open the lid, or connect power and a display, and it runs within minutes.',
    );
  });

  // The console keeps its own copy (the core module would pull the workflow
  // package into the client bundle): this holds it to what pnpm status says.
  test.each([
    ['clamshell-sleep', 1],
    ['clamshell-sleep', 4],
    ['check-failed', 2],
  ] as const)('says what pnpm status says for last=%s, %i check(s)', (last, checks) => {
    const wait = { since: '2026-11-30T11:30:04Z', checks, last, deadline: '2026-11-30T23:30:00Z' };
    const status = wakeWaitText(wait, 'America/Toronto');
    expect(formatWakeWait(wait)).toBe(
      `${status[0]?.toUpperCase()}${status.slice(1)}. Open the lid, or connect power and a display, and it runs within minutes.`,
    );
  });
});

describe('isAttemptPending drift (the worker reads the same moment through @newsroom/core)', () => {
  test("the console's copy agrees with core's on every shape", async () => {
    const core = await import('@newsroom/core');
    const pending = Object.assign(new Error('9 FAILED_PRECONDITION: Workflow task is not scheduled yet.'), { code: 9 });
    const other = Object.assign(new Error('14 UNAVAILABLE: connection refused'), { code: 14 });
    const wrongCode = Object.assign(new Error('Workflow task is not scheduled yet.'), { code: 14 });
    const shapes: unknown[] = [
      new Error('Failed to query Workflow', { cause: pending }),
      new Error('Failed to query Workflow', { cause: other }),
      new Error('Failed to query Workflow', { cause: wrongCode }),
      pending,
      'Workflow task is not scheduled yet',
      undefined,
    ];
    for (const shape of shapes) expect(isAttemptPending(shape)).toBe(core.isAttemptPending(shape));
    expect(shapes.map((s) => core.isAttemptPending(s))).toEqual([true, false, false, true, false, false]);
  });
});

describe("formatDroppedVocabulary drift (row 11: the console keeps a copy of core's wording)", () => {
  test("the console's copy says what edition:report says", async () => {
    const core = await import('@newsroom/core');
    const cases = [
      [],
      [
        { storyId: 9, term: 'Zeta term', status: 'failed', reason: 'gloss does not match' },
        { storyId: 2, status: 'unchecked', reason: 'check timed out' },
        { storyId: 9, term: 'Alpha term', status: 'failed', reason: 'not in the summary' },
      ],
    ] as unknown as Parameters<typeof formatDroppedVocabulary>[0][];
    for (const dropped of cases) expect(formatDroppedVocabulary(dropped)).toBe(core.formatDroppedVocabulary(dropped));
  });
});

describe('sentence (a CLI fragment as a panel sentence)', () => {
  test('capitalizes and ends with one full stop', () => {
    expect(sentence('retrying: the next attempt starts at 06:32; the last attempt failed')).toBe(
      'Retrying: the next attempt starts at 06:32; the last attempt failed.',
    );
    expect(sentence('done.')).toBe('Done.');
    expect(sentence('')).toBe('');
  });
});

// Row 12 of docs/recurring-errors.md: a console view keeps what it showed at render time.
const running = (stage: string): ProgressState => ({
  kind: 'running',
  source: 'scheduled',
  progress: { ...runningScheduled.progress, stage } as never,
});
const finished = (stage: string): ProgressState => ({
  kind: 'finished',
  source: 'scheduled',
  result: { ...finishedScheduled.result, stage } as never,
});

describe('(2026-12-20 real-app validation: Recent editions stayed stale after a publish) refreshKey', () => {
  test('every step that can change the stored row changes the key: render, publish, finish', () => {
    const keys = ['rendering', 'publishing', 'published'].map((s) => refreshKey(running(s)));
    keys.push(refreshKey(finished('published')));
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('a reject refreshes again once the run finishes: the stage moves before the row is written', () => {
    // dailyEditionWorkflow sets stage 'rejected', then awaits markEditionRejected.
    expect(refreshKey(running('rejected'))).not.toBe(refreshKey(finished('rejected')));
    expect(refreshKey(running('awaiting-approval'))).not.toBe(refreshKey(running('rejected')));
  });

  test('a stored row appearing or changing while no run is going changes the key', () => {
    expect(refreshKey({ kind: 'not-running' })).not.toBe(
      refreshKey({ kind: 'not-running', editionStatus: 'published' }),
    );
    const failed = { kind: 'failed', status: 'FAILED', error: 'x', source: 'scheduled' } as const;
    expect(refreshKey(failed)).not.toBe(refreshKey({ ...failed, editionStatus: 'draft' }));
  });

  test('the same state keeps the same key, so polling alone never refreshes the page', () => {
    expect(refreshKey(running('summarizing'))).toBe(refreshKey(running('summarizing')));
  });

  test('states that carry no news about the row give no key (a flapping connection never refreshes)', () => {
    expect(refreshKey({ kind: 'unreachable', error: 'boom' })).toBeNull();
    expect(refreshKey({ kind: 'retrying', source: 'scheduled', text: 'retrying: …' })).toBeNull();
    expect(refreshKey({ kind: 'no-worker', source: 'scheduled', error: 'x' })).toBeNull();
  });
});

describe('(2026-12-20 audit: 3 s polls queued without bound while Temporal or the worker was down) shouldPoll', () => {
  test('every state but a finished run polls, including states added later', () => {
    expect(shouldPoll(finishedScheduled)).toBe(false);
    for (const state of [
      runningScheduled,
      { kind: 'not-running' },
      { kind: 'unreachable', error: 'x' },
      { kind: 'no-worker', source: 'manual', error: 'x' },
      { kind: 'retrying', source: 'manual', text: 'x' },
      { kind: 'failed', status: 'FAILED', error: 'x', source: 'manual' },
    ] as ProgressState[]) {
      expect(shouldPoll(state)).toBe(true);
    }
  });
});

describe('(2026-12-20 audit: the panel kept the date it was rendered on) editionDateAt', () => {
  test.each([
    ['one second before Toronto midnight (winter)', '2026-12-21T04:59:59Z', 'America/Toronto', '2026-12-20'],
    ['Toronto midnight (winter, UTC-5)', '2026-12-21T05:00:00Z', 'America/Toronto', '2026-12-21'],
    ['before Toronto midnight (summer, UTC-4)', '2026-07-15T03:59:59Z', 'America/Toronto', '2026-07-14'],
    ['Toronto midnight (summer)', '2026-07-15T04:00:00Z', 'America/Toronto', '2026-07-15'],
    ['another edition time zone', '2026-12-20T23:30:00Z', 'Europe/Berlin', '2026-12-21'],
  ])('%s', (_label, instant, timeZone, date) => {
    expect(editionDateAt(new Date(instant), timeZone)).toBe(date);
  });
});

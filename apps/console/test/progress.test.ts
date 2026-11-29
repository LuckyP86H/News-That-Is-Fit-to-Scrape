// The panel's "Run now" gate (PR #17 review fix): the button exists only
// for a date nothing has produced or is producing. Lily's finding was the
// panel offering Run now all day for a schedule-produced date — while its
// scheduled run was in progress (state would be 'running', source
// 'scheduled') and after it published (a finished run, or a stored
// 'published' row) — so every state except a truly untouched date must
// refuse here, and `startEdition` backstops the same rule server-side.
import type { DailyEditionResult, DroppedVocabularyCard, EditionProgress } from '@newsroom/core';
import { describe, expect, test } from 'vitest';
import {
  canRunNow,
  droppedStoryReasonLabel,
  formatDroppedStories,
  formatDroppedVocabulary,
  formatPageExcerpts,
  normalizeDailyEditionResult,
  normalizeEditionProgress,
  type ProgressState,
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

  test('droppedVocabulary stays undefined when absent (pre-P1 run) and copies the array when present', () => {
    expect(normalizeEditionProgress(oldProgress).droppedVocabulary).toBeUndefined();
    expect(normalizeDailyEditionResult(oldResult).droppedVocabulary).toBeUndefined();

    expect(normalizeEditionProgress({ ...oldProgress, droppedVocabulary: [] }).droppedVocabulary).toEqual([]);
    expect(normalizeDailyEditionResult({ ...oldResult, droppedVocabulary: [] }).droppedVocabulary).toEqual([]);

    const cards: DroppedVocabularyCard[] = [{ storyId: 4, term: 'inference', reason: 'not verbatim in excerpt' }];
    const normProgress = normalizeEditionProgress({ ...oldProgress, droppedVocabulary: cards });
    const normResult = normalizeDailyEditionResult({ ...oldResult, droppedVocabulary: cards });
    expect(normProgress.droppedVocabulary).toEqual(cards);
    expect(normProgress.droppedVocabulary).not.toBe(cards);
    expect(normResult.droppedVocabulary).toEqual(cards);
    expect(normResult.droppedVocabulary).not.toBe(cards);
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
  });
});

const DROPPED_VOCABULARY_CASES: [readonly DroppedVocabularyCard[], string][] = [
  [[], 'none'],
  [
    [{ storyId: 4, term: 'inference', reason: 'not verbatim in excerpt' }],
    '1 card — story 4 "inference" (not verbatim in excerpt)',
  ],
  [
    [
      { storyId: 9, term: 'quantization', reason: 'definition unsupported by source' },
      { storyId: 3, term: 'token', reason: 'gloss mismatches context' },
      { storyId: 3, term: 'agentic', reason: 'term absent from excerpt' },
    ],
    '3 cards — story 3 "agentic" (term absent from excerpt); story 3 "token" (gloss mismatches context); story 9 "quantization" (definition unsupported by source)',
  ],
];

describe('formatDroppedVocabulary (pinned to @newsroom/core formatDroppedVocabulary: same cases)', () => {
  test.each(DROPPED_VOCABULARY_CASES)('%o → %s', (cards, line) => {
    const snapshot = [...cards];
    expect(formatDroppedVocabulary(cards)).toBe(line);
    expect(cards).toEqual(snapshot);
  });
});

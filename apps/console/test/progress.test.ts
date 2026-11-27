// The panel's "Run now" gate (PR #17 review fix): the button exists only
// for a date nothing has produced or is producing. Lily's finding was the
// panel offering Run now all day for a schedule-produced date — while its
// scheduled run was in progress (state would be 'running', source
// 'scheduled') and after it published (a finished run, or a stored
// 'published' row) — so every state except a truly untouched date must
// refuse here, and `startEdition` backstops the same rule server-side.
import { describe, expect, test } from 'vitest';
import { canRunNow, droppedStoryReasonLabel, formatDroppedStories, type ProgressState } from '../lib/progress.ts';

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

describe('dropped-stories panel labels (LEARNING.md proposals 1+2)', () => {
  test('each reason has a readable label', () => {
    expect(droppedStoryReasonLabel('empty-source')).toBe('empty source');
    expect(droppedStoryReasonLabel('summary-check-failed')).toBe('summary check failed');
    expect(droppedStoryReasonLabel('failed')).toBe('failed');
  });

  test('formats the list the panel renders, story id + readable reason', () => {
    expect(
      formatDroppedStories([
        { storyId: 2, reason: 'empty-source' },
        { storyId: 13, reason: 'summary-check-failed' },
        { storyId: 19, reason: 'failed' },
      ]),
    ).toBe('story 2 (empty source), story 13 (summary check failed), story 19 (failed)');
    expect(formatDroppedStories([])).toBe('');
  });
});

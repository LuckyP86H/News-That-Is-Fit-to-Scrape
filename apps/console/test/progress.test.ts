// The panel's "Run now" gate (PR #17 review fix): the button exists only
// for a date nothing has produced or is producing. Lily's finding was the
// panel offering Run now all day for a schedule-produced date — while its
// scheduled run was in progress (state would be 'running', source
// 'scheduled') and after it published (a finished run, or a stored
// 'published' row) — so every state except a truly untouched date must
// refuse here, and `startEdition` backstops the same rule server-side.
import { describe, expect, test } from 'vitest';
import { canRunNow, type ProgressState } from '../lib/progress.ts';

const runningScheduled: ProgressState = {
  kind: 'running',
  source: 'scheduled',
  progress: { editionDate: '2026-11-24', stage: 'summarizing', missingSources: [], storiesDone: 3, storiesTotal: 20 },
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

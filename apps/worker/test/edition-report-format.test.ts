// Pure formatting for the edition:report CLI: the lines must match the
// console panel's wording exactly, old-shape payloads (no droppedStories or
// droppedVocabulary key, from runs executed by pre-PR code) must be reported
// distinctly from a present-but-empty list, and sorting must not mutate the payload.
import type { DailyEditionResult, DroppedStory, DroppedVocabularyCard, EditionProgress } from '@newsroom/core';
import { describe, expect, test } from 'vitest';
import { formatEditionReport } from '../src/edition-report-format.ts';

const baseProgress: EditionProgress = {
  editionDate: '2026-11-27',
  stage: 'summarizing',
  missingSources: [],
  storiesDone: 5,
  storiesTotal: 20,
  droppedStories: [],
  droppedVocabulary: [],
};

const baseResult: DailyEditionResult = {
  editionDate: '2026-11-27',
  stage: 'published',
  missingSources: [],
  storiesDone: 18,
  storiesTotal: 20,
  droppedStories: [],
  droppedVocabulary: [],
  storyCount: 18,
};

describe('formatEditionReport', () => {
  test('finished published run with drops prints them sorted by storyId with the panel labels and counts', () => {
    const dropped: DroppedStory[] = [
      { storyId: 13, reason: 'summary-check-failed' },
      { storyId: 2, reason: 'summary-check-failed' },
      { storyId: 19, reason: 'failed' },
    ];
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'scheduled',
      workflowId: 'daily-edition-123',
      data: { kind: 'finished', result: { ...baseResult, droppedStories: dropped } },
    });
    expect(out).toContain('Edition 2026-11-27 (scheduled run daily-edition-123)');
    expect(out).toContain('Status: completed (published)');
    expect(out).toContain('Stories: 18 published of 20 clustered');
    expect(out).toContain(
      'Dropped stories: story 2 (summary check failed), story 13 (summary check failed), story 19 (failed)\nDropped vocabulary: none',
    );
  });

  test('finished with empty droppedStories and droppedVocabulary lists prints none for both in order', () => {
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'finished', result: baseResult },
    });
    expect(out).toContain('Dropped stories: none\nDropped vocabulary: none\nPage excerpts: not recorded');
  });

  test('page-excerpt counts: a line when present, "none needed" when empty', () => {
    const report = (pageExcerpts: Record<string, number>) =>
      formatEditionReport({
        editionDate: '2026-11-27',
        source: 'manual',
        workflowId: 'edition-2026-11-27',
        data: { kind: 'finished', result: { ...baseResult, pageExcerpts } },
      });
    expect(report({ enriched: 16, paywall: 1, 'unsupported-host': 1 })).toContain(
      'Page excerpts: 16 of 18 enriched (1 paywall, 1 unsupported-host)',
    );
    expect(report({})).toContain('Page excerpts: none needed');
  });

  test('finished old-shape payload with no droppedStories or droppedVocabulary keys prints the not-recorded lines', () => {
    const oldResult = {
      editionDate: '2026-11-27',
      stage: 'published',
      missingSources: [],
      storiesDone: 18,
      storiesTotal: 20,
      storyCount: 18,
    } as unknown as DailyEditionResult;
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'finished', result: oldResult },
    });
    expect(out).toContain('Dropped stories: not recorded (this run predates drop recording)');
    expect(out).toContain('Dropped vocabulary: not recorded (this run predates vocabulary check)');
    expect(out).not.toContain('Dropped stories: none');
    expect(out).not.toContain('Dropped vocabulary: none');
  });

  test('pre-P1 payloads (droppedStories present, droppedVocabulary undefined) report droppedVocabulary as not recorded in both running and finished states', () => {
    const preP1Progress: EditionProgress = {
      editionDate: '2026-11-27',
      stage: 'summarizing',
      missingSources: [],
      storiesDone: 5,
      storiesTotal: 20,
      droppedStories: [],
    };
    const preP1Result: DailyEditionResult = {
      editionDate: '2026-11-27',
      stage: 'published',
      missingSources: [],
      storiesDone: 20,
      storiesTotal: 20,
      droppedStories: [],
      storyCount: 20,
    };
    const runningOut = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'running', progress: preP1Progress },
    });
    const finishedOut = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'finished', result: preP1Result },
    });
    expect(runningOut).toContain(
      'Dropped stories: none\nDropped vocabulary: not recorded (this run predates vocabulary check)',
    );
    expect(finishedOut).toContain(
      'Dropped stories: none\nDropped vocabulary: not recorded (this run predates vocabulary check)',
    );
  });

  test('non-empty droppedVocabulary prints deterministically sorted cards disjoint from droppedStories without mutating inputs', () => {
    const droppedStories: DroppedStory[] = [{ storyId: 13, reason: 'summary-check-failed' }];
    const droppedVocabulary: DroppedVocabularyCard[] = [
      { storyId: 9, term: 'quantization', reason: 'definition unsupported by source' },
      { storyId: 4, term: 'token', reason: 'gloss mismatches context' },
      { storyId: 4, term: 'agentic', reason: 'term absent from excerpt' },
    ];
    const finishedOut = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'scheduled',
      workflowId: 'daily-edition-123',
      data: {
        kind: 'finished',
        result: { ...baseResult, storyCount: 19, storiesDone: 19, droppedStories, droppedVocabulary },
      },
    });
    expect(finishedOut).toContain(
      'Dropped stories: story 13 (summary check failed)\n' +
        'Dropped vocabulary: 3 cards — story 4 "agentic" (term absent from excerpt); story 4 "token" (gloss mismatches context); story 9 "quantization" (definition unsupported by source)\n' +
        'Page excerpts: not recorded',
    );

    const runningOut = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: {
        kind: 'running',
        progress: {
          ...baseProgress,
          droppedVocabulary: [{ storyId: 5, term: 'inference', reason: 'not verbatim in excerpt' }],
        },
      },
    });
    expect(runningOut).toContain(
      'Dropped stories: none\nDropped vocabulary: 1 card — story 5 "inference" (not verbatim in excerpt)',
    );

    // Input array order is never mutated.
    expect(droppedVocabulary.map((c) => `${c.storyId}:${c.term}`)).toEqual(['9:quantization', '4:token', '4:agentic']);
  });

  test('finished rejected run prints stage, decision and rejection reason', () => {
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: {
        kind: 'finished',
        result: {
          ...baseResult,
          stage: 'rejected',
          storyCount: 0,
          storiesDone: 18,
          decision: 'rejected',
          rejectionReason: 'Rejected from the console',
        },
      },
    });
    expect(out).toContain('Status: completed (rejected)');
    expect(out).toContain('Decision: rejected');
    expect(out).toContain('Rejection reason: Rejected from the console');
    expect(out).toContain('Stories: 0 published of 20 clustered');
  });

  test('running progress prints running status, stage, counts and the dropped lines', () => {
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: {
        kind: 'running',
        progress: { ...baseProgress, droppedStories: [{ storyId: 2, reason: 'summary-check-failed' }] },
      },
    });
    expect(out).toContain('Status: running (stage: summarizing)');
    expect(out).toContain('Stories: 5 done of 20 clustered');
    expect(out).toContain('Dropped stories: story 2 (summary check failed)\nDropped vocabulary: none');
  });

  test('running old-shape payload with no droppedStories key prints the not-recorded lines', () => {
    const oldProgress = {
      editionDate: '2026-11-27',
      stage: 'summarizing',
      missingSources: [],
      storiesDone: 5,
      storiesTotal: 20,
    } as unknown as EditionProgress;
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'running', progress: oldProgress },
    });
    expect(out).toContain('Status: running (stage: summarizing)');
    expect(out).toContain('Dropped stories: not recorded (this run predates drop recording)');
    expect(out).toContain('Dropped vocabulary: not recorded (this run predates vocabulary check)');
    expect(out).not.toContain('Dropped stories: none');
    expect(out).not.toContain('Dropped vocabulary: none');
  });

  test('failed run prints the lowercased status and the failure message', () => {
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'failed', statusName: 'TIMED_OUT', failureMessage: 'Activity task failed' },
    });
    expect(out).toContain('Status: timed out');
    expect(out).toContain('Failure: Activity task failed');
  });

  test('sorting the dropped list does not mutate the input array', () => {
    const dropped: DroppedStory[] = [
      { storyId: 13, reason: 'summary-check-failed' },
      { storyId: 2, reason: 'summary-check-failed' },
    ];
    formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'finished', result: { ...baseResult, droppedStories: dropped } },
    });
    expect(dropped.map((d) => d.storyId)).toEqual([13, 2]);
  });
});

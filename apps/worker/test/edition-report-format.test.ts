// Pure formatting for the edition:report CLI: the lines must match the
// console panel's wording exactly, old-shape payloads (no droppedStories
// key, from runs executed by pre-PR code) must be reported distinctly from
// a present-but-empty list, and sorting must not mutate the payload.
import type { DailyEditionResult, DroppedStory, EditionProgress } from '@newsroom/core';
import { describe, expect, test } from 'vitest';
import { formatEditionReport } from '../src/edition-report-format.ts';

const baseProgress: EditionProgress = {
  editionDate: '2026-11-27',
  stage: 'summarizing',
  missingSources: [],
  storiesDone: 5,
  storiesTotal: 20,
  droppedStories: [],
};

const baseResult: DailyEditionResult = {
  editionDate: '2026-11-27',
  stage: 'published',
  missingSources: [],
  storiesDone: 18,
  storiesTotal: 20,
  droppedStories: [],
  storyCount: 18,
};

describe('formatEditionReport', () => {
  test('(2026-12-29 story-520) drops with causes print one story per line, each with why', () => {
    const dropped: DroppedStory[] = [
      { storyId: 520, reason: 'failed', cause: 'summarizeStory: AI_APICallError: Synthetic provider error' },
      { storyId: 13, reason: 'summary-check-failed', cause: 'summary failed the fact check twice: "x": not stated' },
      { storyId: 2, reason: 'failed' },
    ];
    const out = formatEditionReport({
      editionDate: '2026-12-29',
      source: 'scheduled',
      workflowId: 'daily-edition-520',
      data: { kind: 'finished', result: { ...baseResult, droppedStories: dropped } },
    });
    expect(out).toContain(
      [
        'Dropped stories:',
        '  story 2 (failed)',
        '  story 13 (summary check failed): summary failed the fact check twice: "x": not stated',
        '  story 520 (failed): summarizeStory: AI_APICallError: Synthetic provider error',
      ].join('\n'),
    );
    expect(dropped.map((d) => d.storyId)).toEqual([520, 13, 2]);
  });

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
      'Dropped stories: story 2 (summary check failed), story 13 (summary check failed), story 19 (failed)',
    );
  });

  test('finished with an empty droppedStories list prints none', () => {
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'manual',
      workflowId: 'edition-2026-11-27',
      data: { kind: 'finished', result: baseResult },
    });
    expect(out).toContain('Dropped stories: none');
    expect(out).toContain('Page excerpts: not recorded');
  });

  test('dropped vocabulary: not recorded, none, or each card with its reason', () => {
    const report = (droppedVocabulary?: DailyEditionResult['droppedVocabulary']) =>
      formatEditionReport({
        editionDate: '2026-11-27',
        source: 'manual',
        workflowId: 'edition-2026-11-27',
        data: { kind: 'finished', result: { ...baseResult, droppedVocabulary } },
      });
    expect(report()).toContain('Dropped vocabulary: not recorded');
    expect(report([])).toContain('Dropped vocabulary: none');
    expect(report([{ storyId: 9, term: 'Widget', status: 'failed', reason: 'unsupported' }])).toContain(
      'Dropped vocabulary: story 9 "Widget" (unsupported)',
    );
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

  test('(2026-12-16 story-338/339/341) skipped candidates: each with its source and reason; no line before the patch', () => {
    const report = (skippedCandidates?: DailyEditionResult['skippedCandidates']) =>
      formatEditionReport({
        editionDate: '2026-11-27',
        source: 'manual',
        workflowId: 'edition-2026-11-27',
        data: { kind: 'finished', result: { ...baseResult, ...(skippedCandidates ? { skippedCandidates } : {}) } },
      });
    expect(
      report([
        { headline: 'New Halcyon Flash gains 12 points', sourceId: 'hackernews', reason: 'unreadable-host' },
        { headline: 'AI errands are clumsy', sourceId: 'verge-ai', reason: 'off-topic-teaser' },
        { headline: 'Marlo Venn hints at Quillmark', sourceId: 'hackernews', reason: 'empty' },
      ]),
    ).toContain(
      'Skipped candidates: "Marlo Venn hints at Quillmark" (hackernews, empty); "AI errands are clumsy" (verge-ai, off-topic-teaser); "New Halcyon Flash gains 12 points" (hackernews, unreadable-host)',
    );
    expect(report([])).toContain('Skipped candidates: none');
    expect(report()).not.toContain('Skipped candidates');
  });

  test('finished old-shape payload with no droppedStories key prints the not-recorded line', () => {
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
    expect(out).not.toContain('Dropped stories: none');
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

  test('running progress prints running status, stage, counts and the dropped line', () => {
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
    expect(out).toContain('Dropped stories: story 2 (summary check failed)');
  });

  test('a run waiting at the wake gate prints the wait, not "stage: waiting-for-wake"', () => {
    const out = formatEditionReport({
      editionDate: '2026-11-27',
      source: 'scheduled',
      workflowId: 'daily-edition-workflow-2026-11-27T11:30:00Z',
      data: {
        kind: 'running',
        progress: {
          ...baseProgress,
          stage: 'waiting-for-wake',
          storiesDone: 0,
          storiesTotal: 0,
          wakeWait: {
            since: '2026-11-27T11:30:02Z',
            checks: 1,
            last: 'check-failed',
            deadline: '2026-11-27T23:30:00Z',
          },
        },
      },
    });
    expect(out).toContain(
      'Status: running, waiting for the Mac to wake since 06:30 (the wake check did not complete; 1 check; gives up at 18:30)',
    );
  });

  test('running old-shape payload with no droppedStories key prints the not-recorded line', () => {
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
    expect(out).not.toContain('Dropped stories: none');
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

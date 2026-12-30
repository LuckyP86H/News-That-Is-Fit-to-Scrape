// Pure formatting for the `edition:report` CLI (see edition-report.ts).
// This mirrors the console panel's wording for dropped stories
// (`apps/console/lib/progress.ts`: `droppedStoryReasonLabel` /
// `formatDroppedStories`) so the morning CLI check and the web panel say
// the same thing in the same words. The console's copy cannot be imported
// from the worker (the console is a separate Next.js app and the worker
// must not depend on it), so the tiny label map is duplicated here with
// this cross-reference — keep the two in sync. This module is separate
// from the CLI script itself so the formatting is unit-testable without
// a Temporal server: it takes plain progress/result data and returns the
// exact lines the CLI prints.
import {
  type DailyEditionResult,
  type DroppedStory,
  type EditionProgress,
  formatDroppedVocabulary,
  formatPageExcerpts,
  formatSkippedCandidates,
  type StoryDropReason,
  wakeWaitText,
} from '@newsroom/core';

export type EditionReportData =
  | { kind: 'running'; progress: EditionProgress }
  | { kind: 'finished'; result: DailyEditionResult }
  | { kind: 'failed'; statusName: string; failureMessage?: string };

/** Human-readable label for one drop reason — mirrors `droppedStoryReasonLabel` in apps/console/lib/progress.ts. */
function droppedStoryReasonLabel(reason: StoryDropReason): string {
  switch (reason) {
    case 'summary-check-failed':
      return 'summary check failed';
    case 'failed':
      return 'failed';
  }
}

/**
 * The dropped-stories line for a progress/result payload. A payload from a
 * run executed by pre-PR code has no `droppedStories` key at all, which is
 * reported distinctly from a present-but-empty list: the former means the
 * run predates drop recording, the latter means nothing was dropped.
 */
function droppedStoriesLine(payload: EditionProgress | DailyEditionResult): string {
  const dropped = (payload as { droppedStories?: DroppedStory[] }).droppedStories;
  if (dropped === undefined) {
    return 'Dropped stories: not recorded (this run predates drop recording)';
  }
  if (dropped.length === 0) {
    return 'Dropped stories: none';
  }
  // Sorted by storyId on a copy (never mutate the payload's array), matching
  // the console's formatDroppedStories.
  const sorted = [...dropped].sort((a, b) => a.storyId - b.storyId);
  // With the causes a run records (2026-12-29 story-520), one story per
  // line, each with why; a run before that keeps the one-line list.
  if (sorted.some((d) => d.cause)) {
    return [
      'Dropped stories:',
      ...sorted.map(
        (d) => `  story ${d.storyId} (${droppedStoryReasonLabel(d.reason)})${d.cause ? `: ${d.cause}` : ''}`,
      ),
    ].join('\n');
  }
  const list = sorted.map((d) => `story ${d.storyId} (${droppedStoryReasonLabel(d.reason)})`).join(', ');
  return `Dropped stories: ${list}`;
}

/** The dropped-vocabulary line, with the same missing-versus-empty distinction as dropped stories. */
function droppedVocabularyLine(payload: EditionProgress | DailyEditionResult): string {
  if (payload.droppedVocabulary === undefined) return 'Dropped vocabulary: not recorded';
  if (payload.droppedVocabulary.length === 0) return 'Dropped vocabulary: none';
  return `Dropped vocabulary: ${formatDroppedVocabulary(payload.droppedVocabulary)}`;
}

/** One line naming the podcast children, only for runs that requested any. */
function episodeLines(result: DailyEditionResult): string[] {
  if (!result.episodes?.length) return [];
  const list = result.episodes.map((e) => `${e.language} ${e.status === 'started' ? 'started' : 'failed to start'}`);
  return [`Podcast: ${list.join(', ')}`];
}

/**
 * The page-excerpts line. A run before the 'page-excerpts' patch (or one
 * still before its fetch step) has no counts; an empty count object means
 * no clustered article had a thin excerpt.
 */
function pageExcerptsLine(payload: EditionProgress | DailyEditionResult): string {
  if (payload.pageExcerpts === undefined) return 'Page excerpts: not recorded';
  if (Object.keys(payload.pageExcerpts).length === 0) return 'Page excerpts: none needed';
  return `Page excerpts: ${formatPageExcerpts(payload.pageExcerpts)}`;
}

/**
 * The skipped-candidates line (reserve pool, proposal 2.1): which candidates the sufficiency
 * gate kept out and why, so the morning check can explain a missing story. Runs before the
 * 'reserve-pool-selection' patch, or still before its commit step, print no line.
 */
function skippedCandidatesLines(payload: EditionProgress | DailyEditionResult): string[] {
  if (payload.skippedCandidates === undefined) return [];
  if (payload.skippedCandidates.length === 0) return ['Skipped candidates: none'];
  return [`Skipped candidates: ${formatSkippedCandidates(payload.skippedCandidates)}`];
}

export function formatEditionReport(input: {
  editionDate: string;
  source: 'manual' | 'scheduled';
  workflowId: string;
  data: EditionReportData;
  /** For clock times in the text (a run waiting at the wake gate); default America/Toronto. */
  timeZone?: string;
}): string {
  const lines: string[] = [`Edition ${input.editionDate} (${input.source} run ${input.workflowId})`];
  const { data } = input;
  if (data.kind === 'running') {
    lines.push(
      data.progress.stage === 'waiting-for-wake' && data.progress.wakeWait
        ? `Status: running, ${wakeWaitText(data.progress.wakeWait, input.timeZone ?? 'America/Toronto')}`
        : `Status: running (stage: ${data.progress.stage})`,
    );
    lines.push(`Stories: ${data.progress.storiesDone} done of ${data.progress.storiesTotal} clustered`);
    lines.push(droppedStoriesLine(data.progress));
    lines.push(droppedVocabularyLine(data.progress));
    lines.push(pageExcerptsLine(data.progress));
    lines.push(...skippedCandidatesLines(data.progress));
  } else if (data.kind === 'finished') {
    lines.push(`Status: completed (${data.result.stage})`);
    if (data.result.decision) {
      lines.push(`Decision: ${data.result.decision}`);
    }
    if (data.result.rejectionReason) {
      lines.push(`Rejection reason: ${data.result.rejectionReason}`);
    }
    lines.push(`Stories: ${data.result.storyCount} published of ${data.result.storiesTotal} clustered`);
    lines.push(droppedStoriesLine(data.result));
    lines.push(droppedVocabularyLine(data.result));
    lines.push(pageExcerptsLine(data.result));
    lines.push(...skippedCandidatesLines(data.result));
    // Step 12: a pre-Step-12 result has no exportStatus key at all, which
    // is reported distinctly from a present value, mirroring the
    // dropped-stories line's treatment of a missing key.
    if (data.result.stage === 'published') {
      lines.push(
        data.result.exportStatus === undefined
          ? 'Web export: not recorded (this run predates the Step 12 export)'
          : `Web export: ${data.result.exportStatus}`,
      );
    }
    lines.push(...episodeLines(data.result));
  } else {
    lines.push(`Status: ${data.statusName.toLowerCase().replaceAll('_', ' ')}`);
    if (data.failureMessage) {
      lines.push(`Failure: ${data.failureMessage}`);
    }
  }
  return lines.join('\n');
}

// Temporal contracts for the edition workflow (plan Sections 4.4 and 5, Step 5).
// The query/update *definitions* live here, in the shared contracts package, so the
// console (a Temporal client) imports them from '@newsroom/core' instead of reaching
// into worker internals. This module must stay free of Node APIs and I/O: workflow
// code imports it too, inside Temporal's deterministic sandbox.
import { defineQuery, defineSignal, defineUpdate } from '@temporalio/workflow';
import type { EditionStage } from './edition.ts';
import { type PodcastEpisodeStart, validatePodcastLanguages } from './podcast-contracts.ts';
import type { PodcastLanguage } from './publish-types.ts';

/** Whether an edition waits for a human decision before publishing. */
export type ApprovalMode = 'required' | 'auto';

export type ApprovalDecision = 'approved' | 'rejected';

export interface DailyEditionInput {
  /** Edition date (YYYY-MM-DD). Defaults to today in the edition time zone. */
  editionDate?: string;
  /**
   * 'required' waits in `awaiting-approval` for an approve/reject update (or the timeout).
   * 'auto' publishes as soon as the edition is rendered.
   * An absent field defaults to 'auto' — that is what keeps Step 4 histories replayable:
   * the recorded Step 4 run was started with only `{ editionDate }`, and with 'auto'
   * the workflow issues exactly the same commands it did then (no timer, no wait).
   */
  approval?: ApprovalMode;
  /** How long `awaiting-approval` lasts before the timeout rule applies. Default '2 hours'. */
  approvalTimeout?: string;
  /**
   * Phase 3: languages that get a two-host podcast episode after export
   * (one `episodeWorkflow` child each, behind patched('podcast-episodes')).
   * Absent or empty = no podcast, exactly the pre-Phase-3 command sequence,
   * so recorded histories replay unchanged. A language is added here (via
   * schedule:upsert) only after it passes the audition.
   */
  podcastLanguages?: PodcastLanguage[];
}

/**
 * Why a clustered story did not make it into the published edition.
 * 'summary-check-failed' is a storyWorkflow child that failed with a
 * `SummaryCheckFailed` ApplicationFailure (the self-check rejected both
 * attempts — including a summary that describes its own source material,
 * see `sourceMaterialProblems`); 'failed' is any other child failure (for
 * example summarizeStory's retries exhausted).
 */
export type StoryDropReason = 'summary-check-failed' | 'failed';

/** One story that was clustered for an edition but dropped/skipped, with its reason. Operator visibility only. */
export interface DroppedStory {
  storyId: number;
  reason: StoryDropReason;
}

/**
 * Classifies a rejected storyWorkflow child's error into a drop reason.
 * Pure and duck-typed over unknown shapes so it is unit-testable with plain
 * objects (no Temporal server): it walks the rejection's nested structure —
 * `cause` chains, `failure` objects, and any other nested object values —
 * looking for a Temporal failure whose `type` (or
 * `applicationFailureInfo.type`) is 'SummaryCheckFailed'. Anything else,
 * including non-object inputs, is a generic 'failed'.
 */
export function storyDropReasonForError(err: unknown): StoryDropReason {
  // The whole walk is guarded (fix round, Nit 1): this helper handles
  // unknown shapes, and a hostile object — e.g. a throwing getter reached
  // via Object.values — must not make it throw. A throw inside the
  // workflow would fail the workflow task deterministically, so any
  // internal throw degrades to the generic 'failed'. Real Temporal
  // failure objects are plain data; this is insurance only.
  try {
    const seen = new Set<unknown>();
    const queue: unknown[] = [err];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur === null || typeof cur !== 'object' || seen.has(cur)) continue;
      seen.add(cur);
      const obj = cur as Record<string, unknown>;
      if (obj.type === 'SummaryCheckFailed') return 'summary-check-failed';
      const info = obj.applicationFailureInfo;
      if (
        info !== null &&
        typeof info === 'object' &&
        (info as Record<string, unknown>).type === 'SummaryCheckFailed'
      ) {
        return 'summary-check-failed';
      }
      // `cause`/`failure` are followed explicitly as well as through the
      // generic walk: on real Error/Failure instances they may be
      // non-enumerable, which Object.values would miss.
      for (const value of [obj.cause, obj.failure, ...Object.values(obj)]) {
        if (value !== null && typeof value === 'object') queue.push(value);
      }
    }
  } catch {
    return 'failed';
  }
  return 'failed';
}

/**
 * One line for the page-excerpt counts, shared by the console panel and
 * `edition:report`: e.g. `16 of 18 enriched (1 paywall, 1 unsupported-host)`.
 * Outcomes other than 'enriched' are listed by name, most frequent first
 * (ties by name), so the line is deterministic.
 */
export function formatPageExcerpts(counts: Readonly<Record<string, number>>): string {
  const entries = Object.entries(counts).filter(([, n]) => n > 0);
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  const enriched = counts.enriched ?? 0;
  const others = entries
    .filter(([k]) => k !== 'enriched')
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([k, n]) => `${n} ${k}`);
  return `${enriched} of ${total} enriched${others.length > 0 ? ` (${others.join(', ')})` : ''}`;
}

/** One vocabulary card pruned during checkSummary without failing its parent story. */
export interface DroppedVocabularyCard {
  storyId: number;
  term: string;
  reason: string;
}

/**
 * Deterministic summary line for dropped vocabulary cards, shared by
 * `edition:report` and mirrored in the console progress helper.
 * Sorted by storyId then term on a copy so settlement order never leaks.
 */
export function formatDroppedVocabulary(cards: readonly DroppedVocabularyCard[]): string {
  if (cards.length === 0) return 'none';
  const sorted = [...cards].sort((a, b) => a.storyId - b.storyId || a.term.localeCompare(b.term));
  const items = sorted.map((c) => `story ${c.storyId} "${c.term}" (${c.reason})`).join('; ');
  return `${sorted.length} ${sorted.length === 1 ? 'card' : 'cards'} — ${items}`;
}

/** Live state of one edition run, returned by `progressQuery` and at completion. */
export interface EditionProgress {
  editionDate: string;
  stage: EditionStage;
  missingSources: string[];
  storiesDone: number;
  storiesTotal: number;
  /** Stories clustered but not published, with reasons; explains the storiesTotal − storiesDone gap. */
  droppedStories: DroppedStory[];
  /**
   * Vocabulary cards dropped from published stories during the self-check,
   * with item-level reasons. Disjoint from `droppedStories`: a story that
   * failed twice and was discarded entirely appears only in `droppedStories`,
   * never here, so counts in `edition:report` are never double-counted.
   * Absent for runs executed before the P1 vocabulary check landed.
   */
  droppedVocabulary?: DroppedVocabularyCard[];
  /**
   * Page-excerpt fetches for thin-excerpt articles, counted by outcome
   * ('enriched', 'paywall', 'unsupported-host', ...; 'failed' when the
   * activity itself failed after its retries). Absent for runs before the
   * 'page-excerpts' patch, and until the fetches start.
   */
  pageExcerpts?: Record<string, number>;
  /** Set once an approve/reject update lands (or the timeout decides). */
  decision?: ApprovalDecision;
  /** The reason passed with a reject update, when one was given. */
  rejectionReason?: string;
}

/**
 * Step 12: whether the published edition was exported to the web (R2).
 * 'exported' — the export activity completed; 'failed' — it gave up after
 * its bounded retries and the workflow still completed (publishing is
 * never undone or blocked by an export failure). Absent on the rejected
 * path (export is never attempted) and on results from runs executed by
 * pre-Step-12 code — consumers must tolerate a missing field exactly as
 * they tolerate a missing `droppedStories` (see the normalize helpers in
 * apps/console/lib/progress.ts).
 */
export type ExportStatus = 'exported' | 'failed';

export interface DailyEditionResult extends EditionProgress {
  stage: 'published' | 'rejected';
  storyCount: number;
  exportStatus?: ExportStatus;
  /** Phase 3: podcast children started after export (absent when podcastLanguages was absent/empty). */
  podcastEpisodes?: PodcastEpisodeStart[];
}

/** The default approval wait: plan Section 2.3 decision 10 (auto-publish on timeout). */
export const DEFAULT_APPROVAL_TIMEOUT = '2 hours';

const DURATION_UNITS: Record<string, number> = {
  ms: 1,
  millisecond: 1,
  milliseconds: 1,
  s: 1_000,
  sec: 1_000,
  secs: 1_000,
  second: 1_000,
  seconds: 1_000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
};

/**
 * Parses a human duration ('2 hours', '30 minutes', '5 seconds', '500 ms', or a bare
 * number of milliseconds) into milliseconds. Pure and deterministic, so workflow code
 * can use it: Temporal's `condition()` wants a number here, while the workflow input
 * keeps the plan Section 4.4 string shape. Throws on anything unparseable.
 */
export function parseApprovalTimeoutMs(value: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(value);
  const amount = match ? Number(match[1]) : Number.NaN;
  const unit = match?.[2]?.toLowerCase() ?? '';
  const factor = unit === '' ? 1 : DURATION_UNITS[unit];
  if (!match || !Number.isFinite(amount) || factor === undefined || amount <= 0) {
    throw new Error(`Invalid approval timeout "${value}" (examples: '2 hours', '30 minutes', '5 seconds')`);
  }
  return Math.round(amount * factor);
}

/** The approval modes a workflow input may carry; anything else is refused (see below). */
export const APPROVAL_MODES: readonly ApprovalMode[] = ['required', 'auto'];

/**
 * Validates a workflow input's approval fields, purely and deterministically,
 * so both the workflow (at its very top, before the first await) and the
 * start-edition CLI (at parse time, before anything is started) refuse bad
 * values with the same errors (PR #16 review). Before this check, an
 * unrecognized `approval` value silently behaved as 'auto' — the
 * `(input.approval ?? 'auto') === 'required'` test is false for any other
 * string — and an invalid `approvalTimeout` only surfaced when the approval
 * wait was reached, after the whole edition had rendered.
 *
 * Replay safety: an ABSENT `approval` (the Step 4 histories carry only
 * `{ editionDate }`) is valid and still defaults to 'auto', and an absent
 * `approvalTimeout` is valid; only present-but-invalid values throw. The
 * check issues no Temporal commands, so replaying a recorded history is
 * unaffected.
 */
export function validateDailyEditionInput(input: DailyEditionInput): void {
  if (input.approval !== undefined && !APPROVAL_MODES.includes(input.approval)) {
    throw new Error(`Invalid approval mode "${input.approval}" (expected 'required' or 'auto')`);
  }
  if (input.approvalTimeout !== undefined) {
    if (typeof input.approvalTimeout !== 'string') {
      throw new Error(
        `Invalid approval timeout "${input.approvalTimeout}" (examples: '2 hours', '30 minutes', '5 seconds')`,
      );
    }
    parseApprovalTimeoutMs(input.approvalTimeout);
  }
  validatePodcastLanguages(input.podcastLanguages);
}

/** Task queue the edition workflow runs on (mirrors apps/worker's queues.ts, which the console must not import). */
export const NEWSROOM_TASK_QUEUE = 'newsroom';

/** Progress of the running edition: stage, story counters, missing sources. */
export const progressQuery = defineQuery<EditionProgress>('progress');

/**
 * Approve the edition waiting in `awaiting-approval`. The workflow's validator
 * refuses this update in any other stage (or after a decision was already made),
 * and the refusal is returned to the caller as an error.
 */
export const approveUpdate = defineUpdate<void, []>('approve');

/** Reject the edition waiting in `awaiting-approval`; it is then NOT published. Same validator as approve. */
export const rejectUpdate = defineUpdate<void, [reason: string]>('reject');

// ---------------------------------------------------------------------------
// Step 10: the news-desk entity workflow. One long-lived workflow instance is
// the "news desk": clients tell it which topics to watch with signals, ask it
// to scan published editions, and read its state back with a query. It uses
// continue-as-new to keep its history small (see workflows/index.ts).
// ---------------------------------------------------------------------------

/** One watchlist change: add or remove a topic (matched case-insensitively). */
export interface WatchTopicCommand {
  action: 'add' | 'remove';
  topic: string;
}

/** One published story that matched a watched topic. */
export interface DeskMatch {
  topic: string;
  storyId: number;
  headline: string;
  editionDate: string;
}

/** The news desk's full state — also the continue-as-new carry-over shape. */
export interface NewsDeskState {
  topics: string[];
  matches: DeskMatch[];
  /** Story IDs already recorded as matches, so a rescan never duplicates one. */
  seenStoryIds: number[];
  /** Signals handled in the current run (reset by continue-as-new). */
  eventsHandled: number;
  /** How many times this desk has continued as new. */
  generation: number;
  /** The most recent scan's match count, or null before the first scan. */
  lastScanMatches: number | null;
}

export interface NewsDeskInput {
  /** Continue as new after this many handled signals (default 25). */
  continueAfterEvents?: number;
  /** Carried state from the previous run, set only by continue-as-new. */
  state?: NewsDeskState;
}

/** Add or remove a watched topic. */
export const watchTopicSignal = defineSignal<[WatchTopicCommand]>('watchTopic');

/** Ask the desk to scan newly published editions for its watched topics now. */
export const scanEditionsSignal = defineSignal('scanEditions');

/** The desk's current state: watchlist, matches, counters. */
export const newsDeskQuery = defineQuery<NewsDeskState>('newsDeskState');

// ---------------------------------------------------------------------------
// Step 10: the deep-dive agent. A console button starts one workflow per
// story; progress is read back with this query and the finished briefing is
// the workflow's result (also stored by an activity — see the workflow).
// ---------------------------------------------------------------------------

export interface DeepDiveInput {
  storyId: number;
  /** Model ID passed to the worker's configured provider (default: the newsroom model name). */
  modelId?: string;
}

export interface DeepDiveProgress {
  storyId: number;
  stage: 'starting' | 'researching' | 'writing' | 'done' | 'failed';
  /** Tool names invoked so far, in order (fetchArticlePage / findRelatedStories). */
  toolCalls: string[];
  /** Model steps completed so far. */
  steps: number;
  /** The finished briefing, once stage is 'done'. */
  result?: string;
  error?: string;
}

export const deepDiveQuery = defineQuery<DeepDiveProgress>('deepDiveProgress');

// Temporal contracts for the edition workflow (plan Sections 4.4 and 5, Step 5).
// The query/update *definitions* live here, in the shared contracts package, so the
// console (a Temporal client) imports them from '@newsroom/core' instead of reaching
// into worker internals. This module must stay free of Node APIs and I/O: workflow
// code imports it too, inside Temporal's deterministic sandbox.
import { defineQuery, defineSignal, defineUpdate } from '@temporalio/workflow';
import { type EditionStage, parseEditionDate } from './edition.ts';
import { type EpisodeOutcome, PODCAST_LANGUAGES, type PodcastLanguage } from './episode.ts';
import type { DroppedVocabulary } from './vocabulary.ts';

/** How long one hosted model attempt may take before the chain moves to the next model. */
export const HOSTED_MODEL_TIMEOUT_MS = 90_000;
/** Time kept for the local model at the end of a chain, including loading it. */
export const LOCAL_MODEL_BUDGET_MS = 5 * 60_000;
/**
 * Start-to-close timeout of the model activities. It has to cover the worst
 * case of one attempt: every hosted model of a chain timing out, then the local
 * model. Room for three hosted models (the Tier 1 checker of proposal 2.3:
 * gemini-3.8-flash, gemini-3.5-flash-lite, deepseek-flash); a test holds
 * config/newsroom.json to it. Activity timeouts are not part of a workflow's
 * replayed commands, so changing this is replay-safe (test/replay.test.ts).
 */
export const LLM_ACTIVITY_TIMEOUT_MS = 3 * HOSTED_MODEL_TIMEOUT_MS + LOCAL_MODEL_BUDGET_MS;

/** How long one hosted model attempt at a whole podcast script, plan or check may take. */
export const SCRIPT_MODEL_TIMEOUT_MS = 4 * 60_000;
/**
 * Start-to-close timeout of the script activities. Writing a script is two
 * model calls (plan, then script), and each may time out on both hosted models
 * of the chain: 4 attempts, plus a few minutes for the database and files.
 * A test holds config/newsroom.json's script chains to it. Note the worst
 * case is now higher: a targeted revise can cost a repair call plus a
 * fallback rewrite, and writeEpisodeScript may revise up to three times
 * (initial draft plus two guard rounds) before the workflow's own rewrites.
 * Raising this budget changes recorded activity options, so it needs a
 * replay-compatibility decision rather than a drive-by bump.
 */
export const SCRIPT_ACTIVITY_TIMEOUT_MS = 2 * 2 * SCRIPT_MODEL_TIMEOUT_MS + 4 * 60_000;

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
   * Languages that get a podcast episode after the export, one child workflow
   * each. Absent or empty: no episodes. A language is listed only once the
   * owner has passed it at the listening audition.
   */
  podcastLanguages?: PodcastLanguage[];
  /**
   * Minimum stories that must survive summarization/fact-checking before the
   * edition may publish; below this threshold the circuit breaker rolls back
   * clustered rows so a retry can recover the day instead of publishing empty.
   */
  minStories?: number;
  /** How long to sleep between sustainable-wake checks during clamshell DarkWake. Default '5 minutes'. */
  wakePollInterval?: string;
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
  /**
   * Why, in one line (`storyDropCause`): the activity that gave up, the
   * error's type and its innermost message. Absent for runs before
   * 2026-12-29 and for a failure that carries no message.
   */
  cause?: string;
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
 * The root cause of a failed story child, for the edition's failure message:
 * the message at the end of the failure's cause chain (child workflow →
 * activity → the provider's error), cut to `max` characters. Undefined when
 * there is none. Guarded like storyDropReasonForError, since it runs inside
 * the workflow: any internal throw gives undefined. On 2026-12-20 the
 * breaker's "only 0 of 20 stories passed" was all a stopped Ollama left.
 */
export function storyFailureCause(err: unknown, max = 160): string | undefined {
  try {
    let message: string | undefined;
    let cur: unknown = err;
    for (let depth = 0; cur !== null && typeof cur === 'object' && depth < 10; depth++) {
      const m = (cur as { message?: unknown }).message;
      if (typeof m === 'string' && m.trim() !== '') message = m.trim();
      cur = (cur as { cause?: unknown }).cause;
    }
    if (message === undefined) return undefined;
    return message.length > max ? `${message.slice(0, max - 1)}…` : message;
  } catch {
    return undefined;
  }
}

/** Failure types that add nothing to the message: SummaryCheckFailed is already the drop reason. */
const UNINFORMATIVE_FAILURE_TYPES = new Set(['Error', 'ApplicationFailure', 'SummaryCheckFailed']);

/**
 * Why a story child failed, in one line for the dropped-stories list:
 * `<activity>: <type>: <message>`, e.g. `summarizeStory: AI_APICallError:
 * Insufficient Balance`. Each part appears only when the failure chain has
 * it: the activity that gave up (the first `activityType` on the chain), the
 * innermost message's failure type when it says more than "Error", and the
 * innermost non-empty message, cut to `max` characters. A fact-check failure
 * names its story itself ("story 520: summary failed…"); that prefix is
 * dropped, since the list already says which story. Duck-typed and guarded
 * like storyFailureCause, since it runs inside the workflow: any internal
 * throw gives undefined. 2026-12-29: story-520 was listed as "summary check failed"
 * by the console, `edition:report` and `pnpm status`; the reason was only in
 * the child's Temporal history.
 */
export function storyDropCause(err: unknown, max = 300): string | undefined {
  try {
    let activity: string | undefined;
    let message: string | undefined;
    let type: string | undefined;
    let cur: unknown = err;
    for (let depth = 0; cur !== null && typeof cur === 'object' && depth < 10; depth++) {
      const node = cur as { activityType?: unknown; message?: unknown; type?: unknown; cause?: unknown };
      if (activity === undefined && typeof node.activityType === 'string' && node.activityType !== '') {
        activity = node.activityType;
      }
      if (typeof node.message === 'string' && node.message.trim() !== '') {
        message = node.message.trim();
        type = typeof node.type === 'string' && !UNINFORMATIVE_FAILURE_TYPES.has(node.type) ? node.type : undefined;
      }
      cur = node.cause;
    }
    if (message === undefined) return undefined;
    // One line means one line: a provider message with newlines (a JSON error
    // body, a stack fragment) must not break the dropped-stories list.
    const flat = message.replace(/^story \d+: /, '').replace(/\s+/g, ' ');
    const line = [activity, type, flat].filter(Boolean).join(': ');
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
  } catch {
    return undefined;
  }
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

/**
 * One line for the dropped vocabulary cards, shared wording for the console
 * panel and `edition:report`. Sorted by story, then term, because stories
 * report as they settle.
 */
export function formatDroppedVocabulary(dropped: readonly DroppedVocabulary[]): string {
  return [...dropped]
    .sort((a, b) => a.storyId - b.storyId || (a.term ?? '').localeCompare(b.term ?? ''))
    .map((d) => {
      const card = d.term === undefined ? 'all cards' : `"${d.term}"`;
      const why = d.status === 'unchecked' ? `unchecked: ${d.reason}` : d.reason;
      return `story ${d.storyId} ${card} (${why})`;
    })
    .join('; ');
}

/**
 * Why the reserve pool's input-sufficiency gate kept a candidate out of the edition
 * (proposal 2.1): 'unreadable-host' — a 0-body link to a host no page fetch can read
 * (twitter.com / x.com); 'empty' — still no text after its page fetch failed or was refused
 * (2026-12-16 story-338); 'off-topic-teaser' — a short "[…]" hook that does not share the
 * headline's subject (story-339); 'thin' — on topic but under the minimum body, and not needed
 * because grounded stories filled the edition.
 */
export type CandidateSkipReason = 'unreadable-host' | 'empty' | 'off-topic-teaser' | 'thin';

/** One candidate story the gate kept out, by headline and (first) source. Operator visibility only. */
export interface SkippedCandidate {
  headline: string;
  sourceId: string;
  reason: CandidateSkipReason;
}

/** One line for the skipped candidates, shared wording for `edition:report` and the console. */
export function formatSkippedCandidates(skipped: readonly SkippedCandidate[]): string {
  return [...skipped]
    .sort((a, b) => a.reason.localeCompare(b.reason) || a.headline.localeCompare(b.headline))
    .map((s) => `"${s.headline}" (${s.sourceId}, ${s.reason})`)
    .join('; ');
}

/** A run waiting at the sustainable-wake gate (proposal Track 1, Option 1A). */
export interface WakeWait {
  /** When the gate first found the host not sustainably awake (ISO). */
  since: string;
  /** Wake checks made so far. */
  checks: number;
  /** The last check's reason: 'clamshell-sleep', or 'check-failed' when the check itself did not complete. */
  last: string;
  /** When the gate gives up with HostAsleep (ISO): the scheduled start plus the 12-hour catch-up window. */
  deadline: string;
}

/**
 * Plain wording for a run at the wake gate, shared by `pnpm status`,
 * `edition:report` and the console: "waiting for the Mac to wake since 06:30
 * (lid closed; 12 checks; gives up at 18:30)". Pure (Intl only).
 */
export function wakeWaitText(wait: WakeWait, timeZone: string): string {
  const at = (iso: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
      new Date(iso),
    );
  const why = wait.last === 'check-failed' ? 'the wake check did not complete' : 'lid closed';
  return `waiting for the Mac to wake since ${at(wait.since)} (${why}; ${wait.checks} ${wait.checks === 1 ? 'check' : 'checks'}; gives up at ${at(wait.deadline)})`;
}

/**
 * Plain wording for a run waiting out a workflow retry's backoff, shared by
 * `pnpm status`, `edition:report` and the morning check: "retrying: attempt 2
 * starts at 06:52; the last attempt failed: <why>". The caller clips the
 * message if it must. Pure (Intl only).
 */
export function retryText(retry: EditionRetry, timeZone: string): string {
  const attempt = retry.attempt ? `attempt ${retry.attempt}` : 'the next attempt';
  const when = retry.at
    ? ` starts at ${new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(retry.at))}`
    : ' starts shortly';
  return `retrying: ${attempt}${when}; the last attempt failed${retry.message ? `: ${retry.message}` : ''}`;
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
   * Vocabulary cards kept out of published stories by the vocabulary check.
   * Absent for runs before the 'vocabulary-check' patch, and until a story
   * reports; empty means every card so far passed.
   */
  droppedVocabulary?: DroppedVocabulary[];
  /**
   * Page-excerpt fetches for thin-excerpt articles, counted by outcome
   * ('enriched', 'paywall', 'unsupported-host', ...; 'failed' when the
   * activity itself failed after its retries). Absent for runs before the
   * 'page-excerpts' patch, and until the fetches start.
   */
  pageExcerpts?: Record<string, number>;
  /**
   * Candidates the reserve pool's sufficiency gate kept out of the edition, with reasons.
   * Absent for runs before the 'reserve-pool-selection' patch, and until the commit step.
   */
  skippedCandidates?: SkippedCandidate[];
  /**
   * One entry per requested podcast language, once the episode children have
   * been started. 'started' says nothing about how the episode ends: that is in
   * the child workflow and the `episodes` row. Absent when none were requested.
   */
  episodes?: EpisodeOutcome[];
  /**
   * Set while the run waits at the sustainable-wake gate (stage
   * 'waiting-for-wake') and kept afterwards as the record of that wait.
   * Absent when the host was awake at the first check.
   */
  wakeWait?: WakeWait;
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
  // The date names files the edition writes and the circuit breaker's rollback
  // deletes (.data/editions/<date>.md|json|xml): only a real YYYY-MM-DD passes.
  if (input.editionDate !== undefined) {
    if (typeof input.editionDate !== 'string') {
      throw new Error(`Invalid edition date "${String(input.editionDate)}", expected YYYY-MM-DD`);
    }
    parseEditionDate(input.editionDate);
  }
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
  if (input.podcastLanguages !== undefined) {
    const languages: unknown = input.podcastLanguages;
    if (
      !Array.isArray(languages) ||
      languages.some((l) => !(PODCAST_LANGUAGES as readonly unknown[]).includes(l)) ||
      new Set(languages).size !== languages.length
    ) {
      throw new Error(
        `Invalid podcast languages ${JSON.stringify(languages)} (expected a list of ${PODCAST_LANGUAGES.join(', ')} without repeats)`,
      );
    }
  }
  if (input.minStories !== undefined) {
    if (typeof input.minStories !== 'number' || !Number.isInteger(input.minStories) || input.minStories < 1) {
      throw new Error(`Invalid minStories "${String(input.minStories)}" (expected a whole number >= 1)`);
    }
  }
  if (input.wakePollInterval !== undefined) {
    if (typeof input.wakePollInterval !== 'string') {
      throw new Error(
        `Invalid wakePollInterval "${String(input.wakePollInterval)}" (examples: '5 minutes', '1 second')`,
      );
    }
    parseApprovalTimeoutMs(input.wakePollInterval);
  }
}

/** Task queue the edition workflow runs on (mirrors apps/worker's queues.ts, which the console must not import). */
export const NEWSROOM_TASK_QUEUE = 'newsroom';

/** Progress of the running edition: stage, story counters, missing sources. */
export const progressQuery = defineQuery<EditionProgress>('progress');

/**
 * Whether a progress query failed because the run has no workflow task yet:
 * a workflow retry's next attempt waits out its backoff first. With a
 * deadline the server answers `9 FAILED_PRECONDITION: Workflow task is not
 * scheduled yet.`; the client wraps the gRPC error as the cause of a
 * ServiceError, so this walks the cause chain. The console keeps a copy
 * (apps/console/lib/progress.ts, which client components import and so must
 * not pull in this module); a console test pins the two together.
 */
export function isAttemptPending(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e instanceof Error && depth < 5; depth++, e = e.cause) {
    const code = (e as { code?: unknown }).code;
    if ((code === undefined || code === 9) && /workflow task is not scheduled yet/i.test(e.message)) return true;
  }
  return false;
}

/**
 * A run that Temporal reports RUNNING but that is waiting out a workflow
 * retry's backoff: its last attempt failed and the next has not started.
 * `at` is when the next attempt starts (absent when Temporal did not say),
 * `attempt` is that attempt's number, and `message` is why the last one failed.
 */
export interface EditionRetry {
  at?: string;
  attempt?: number;
  message?: string;
}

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

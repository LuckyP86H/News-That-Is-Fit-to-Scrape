// Workflow code runs in Temporal's deterministic sandbox:
// no I/O, no Node APIs, no database. Import only @newsroom/core contracts and activity *types*.
import {
  approveUpdate,
  type DailyEditionInput,
  type DailyEditionResult,
  DEFAULT_APPROVAL_TIMEOUT,
  type EditionProgress,
  PROMPT_VERSION,
  parseApprovalTimeoutMs,
  progressQuery,
  rejectUpdate,
  SCHEDULED_START_TIME_ATTRIBUTE,
  validateDailyEditionInput,
} from '@newsroom/core';
import { ApplicationFailure, condition, proxyActivities, setHandler, workflowInfo } from '@temporalio/workflow';
import type { Activities } from '../activities/index.ts';

export type { DailyEditionInput, DailyEditionResult } from '@newsroom/core';

const { echo } = proxyActivities<Activities>({ startToCloseTimeout: '10 seconds' });

/** Step 1 placeholder: proves the worker, bundler and client are wired up. */
export async function ping(message: string): Promise<string> {
  return await echo(message);
}

// Step 4 (plan Section 4.4): three activity proxies, each with its own options.
// Step 5 adds the interaction pieces below: progress query, approve/reject updates, approval wait.
const io = proxyActivities<
  Pick<
    Activities,
    'listSources' | 'resolveEditionDate' | 'clusterStories' | 'renderEdition' | 'publishEdition' | 'markEditionRejected'
  >
>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '1 minute',
  retry: { maximumAttempts: 3 },
});
const feeds = proxyActivities<Pick<Activities, 'fetchFeed'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '30 seconds',
  retry: {
    initialInterval: '2 seconds',
    backoffCoefficient: 2,
    maximumAttempts: 4,
    nonRetryableErrorTypes: ['FeedNotFound', 'FeedParseError'],
  },
});
const llm = proxyActivities<Pick<Activities, 'summarizeStory'>>({
  taskQueue: 'llm',
  // About 3x the per-story time measured in Step 0 (plan Section 4.4); heartbeats prove liveness meanwhile.
  startToCloseTimeout: '5 minutes',
  heartbeatTimeout: '30 seconds',
  scheduleToCloseTimeout: '60 minutes',
  retry: { maximumAttempts: 3 },
});

/**
 * The time this run was scheduled to start, when a Schedule started it.
 * Temporal sets the `TemporalScheduledStartTime` system search attribute on
 * schedule-started workflows (Step 6, verified against SDK 1.26: it is on
 * `workflowInfo().searchAttributes`, Datetime values decoding to Dates).
 * Returns an ISO string for the `resolveEditionDate` activity, or undefined
 * for manual runs. Reading workflow info issues no commands, so this is safe
 * for replay — and it is only consulted when the input carries no explicit
 * date, which keeps the Step 4 history (explicit date) replaying identically.
 */
function scheduledStartTimeIso(): string | undefined {
  const first = workflowInfo().searchAttributes[SCHEDULED_START_TIME_ATTRIBUTE]?.[0];
  if (first instanceof Date) return first.toISOString();
  if (typeof first === 'string' && first !== '') return first;
  return undefined;
}

/**
 * One day's edition, end to end. Partial failure is normal: a feed that fails is recorded
 * as missing, and a story whose summary keeps failing is left out — the edition still publishes.
 * Publishing is idempotent per date, so the edition is published exactly once.
 *
 * Step 5: when `input.approval` is 'required', the workflow waits in `awaiting-approval`
 * between rendering and publishing for an approve/reject update. On timeout it
 * auto-publishes (plan Section 2.3 decision 10). When `approval` is absent the
 * workflow defaults to 'auto' and publishes straight away — the Step 4 behaviour,
 * which is what keeps the recorded Step 4 history replayable.
 *
 * Step 6: a run started by the daily Schedule carries no `editionDate`; the
 * workflow then dates the edition from the schedule's scheduled start time
 * (see `scheduledStartTimeIso`), never from the time it happens to run.
 */
export async function dailyEditionWorkflow(input: DailyEditionInput = {}): Promise<DailyEditionResult> {
  // Validate the approval inputs before anything else (PR #16 review): an
  // unrecognized approval value must be refused here, not silently treated
  // as 'auto', and an invalid approvalTimeout must fail now, not after the
  // edition has rendered. Pure and command-free, and absent fields stay
  // valid — the Step 4 history (only `{ editionDate }`) replays unchanged.
  // The refusal is rethrown as a non-retryable ApplicationFailure: a plain
  // error escaping a workflow is a workflow *task* failure, which Temporal
  // retries forever — the run would wedge, not fail (proven by the fix
  // round's first local run of the tests below, which timed out instead of
  // failing). An ApplicationFailure ends the run as failed, with the
  // validator's message as the cause the client sees.
  try {
    validateDailyEditionInput(input);
  } catch (err) {
    throw ApplicationFailure.nonRetryable(err instanceof Error ? err.message : String(err), 'InvalidDailyEditionInput');
  }
  const state: EditionProgress = {
    editionDate: input.editionDate ?? '',
    stage: 'starting',
    missingSources: [],
    storiesDone: 0,
    storiesTotal: 0,
  };
  let decision: 'approved' | 'rejected' | undefined;

  // Handlers are registered before the first await, so a client can query progress
  // (or be refused by a validator) from the moment the workflow starts.
  setHandler(progressQuery, () => ({ ...state, missingSources: [...state.missingSources] }));
  const refuseUnlessAwaiting = (action: string): void => {
    if (decision !== undefined) {
      throw new Error(
        `Cannot ${action}: edition ${state.editionDate || '(date pending)'} already decided (${decision})`,
      );
    }
    if (state.stage !== 'awaiting-approval') {
      throw new Error(
        `Cannot ${action}: edition ${state.editionDate || '(date pending)'} is not awaiting approval (stage: ${state.stage})`,
      );
    }
  };
  // Runtime argument validation (Step 5 fix round): the defineUpdate type
  // parameters in @newsroom/core are compile-time only, so a client can still
  // send missing, wrong-typed or extra arguments at runtime (proven in CI,
  // workflow run 45407237049: the shipped workflow accepted all three).
  // Temporal update validators receive the update's arguments, so these pure
  // checks run in the validators below, before any handler or state change.
  const refuseBadApproveArgs = (...args: unknown[]): void => {
    if (args.length !== 0) {
      throw new Error(
        `Cannot approve: edition ${state.editionDate || '(date pending)'} approve takes no arguments (received ${args.length})`,
      );
    }
  };
  const refuseBadRejectReason = (reason: unknown): void => {
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new Error(
        `Cannot reject: edition ${state.editionDate || '(date pending)'} rejection reason must be a non-empty string`,
      );
    }
  };
  setHandler(
    approveUpdate,
    () => {
      decision = 'approved';
      state.decision = decision;
    },
    {
      validator: (...args: unknown[]) => {
        refuseUnlessAwaiting('approve');
        refuseBadApproveArgs(...args);
      },
    },
  );
  // Explicit type arguments: with a [string] update and an options object, TypeScript 7
  // cannot infer setHandler's generics and rejects the call (verified against SDK 1.26).
  setHandler<void, [string], typeof rejectUpdate>(
    rejectUpdate,
    (reason: string) => {
      decision = 'rejected';
      state.decision = decision;
      state.rejectionReason = reason;
    },
    {
      validator: (reason: unknown) => {
        refuseUnlessAwaiting('reject');
        refuseBadRejectReason(reason);
      },
    },
  );

  // Step 6: with no explicit date, the edition dates itself from the
  // schedule's scheduled start time (catch-up and backfill runs keep their
  // slot's date); the activity falls back to today in Toronto when this run
  // was not schedule-started. An explicit input date never reaches this call.
  const editionDate =
    input.editionDate ?? (await io.resolveEditionDate({ scheduledStartTime: scheduledStartTimeIso() }));
  state.editionDate = editionDate;

  state.stage = 'fetching';
  const sources = await io.listSources();
  const fetched = await Promise.allSettled(sources.map((sourceId) => feeds.fetchFeed({ sourceId })));
  state.missingSources = sources.filter((_, i) => fetched[i]?.status === 'rejected');

  state.stage = 'clustering';
  const storyIds = await io.clusterStories({ editionDate });
  state.storiesTotal = storyIds.length;

  state.stage = 'summarizing';
  await Promise.allSettled(
    storyIds.map(async (storyId) => {
      await llm.summarizeStory({ storyId, promptVersion: PROMPT_VERSION });
      state.storiesDone++;
    }),
  );
  // A story whose summary keeps failing is left out of the edition. That isn't fatal.

  state.stage = 'rendering';
  const rendered = await io.renderEdition({ editionDate, missingSources: state.missingSources });

  if ((input.approval ?? 'auto') === 'required') {
    state.stage = 'awaiting-approval';
    const decided = await condition(
      () => decision !== undefined,
      parseApprovalTimeoutMs(input.approvalTimeout ?? DEFAULT_APPROVAL_TIMEOUT),
    );
    if (!decided && decision === undefined) {
      // Timeout rule (plan Section 2.3 #10): nobody decided, so auto-publish.
      decision = 'approved';
      state.decision = decision;
    }
    if (decision === 'rejected') {
      state.stage = 'rejected';
      // Persist the rejection (status + reason) on the editions row: without
      // this the row stayed 'draft' forever and the reason lived only in the
      // workflow result (PR #16 review). This call is unreachable for Step 4
      // histories — it needs approval 'required' plus a reject update — so
      // replay of the recorded history issues no new commands.
      await io.markEditionRejected({ editionDate, reason: state.rejectionReason ?? '' });
      return { ...state, stage: 'rejected', storyCount: rendered.storyCount };
    }
  }

  state.stage = 'publishing';
  await io.publishEdition({ editionDate }); // does nothing if this date is already published
  state.stage = 'published';

  return { ...state, stage: 'published', storyCount: rendered.storyCount };
}

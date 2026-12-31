// Workflow code runs in Temporal's deterministic sandbox:
// no I/O, no Node APIs, no database. Import only @newsroom/core contracts and activity *types*.
import {
  approveUpdate,
  type DailyEditionInput,
  type DailyEditionResult,
  DEFAULT_APPROVAL_TIMEOUT,
  type DroppedVocabulary,
  type EditionProgress,
  type EpisodeOutcome,
  LLM_ACTIVITY_TIMEOUT_MS,
  type NewsDeskInput,
  type NewsDeskState,
  newsDeskQuery,
  PROMPT_VERSION,
  parseApprovalTimeoutMs,
  progressQuery,
  rejectUpdate,
  SCHEDULED_START_TIME_ATTRIBUTE,
  scanEditionsSignal,
  storyDropCause,
  storyDropReasonForError,
  storyFailureCause,
  validateDailyEditionInput,
  watchTopicSignal,
} from '@newsroom/core';
import {
  ApplicationFailure,
  CancellationScope,
  condition,
  continueAsNew,
  deprecatePatch,
  executeChild,
  isCancellation,
  log,
  ParentClosePolicy,
  patched,
  proxyActivities,
  setHandler,
  startChild,
  WorkflowIdReusePolicy,
  workflowInfo,
} from '@temporalio/workflow';
import type { Activities } from '../activities/index.ts';
import { episodeWorkflow } from './episode.ts';
import { waitForSustainableWake } from './wake-gate.ts';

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
    | 'listSources'
    | 'resolveEditionDate'
    | 'checkSustainableWake'
    | 'clusterStories'
    | 'selectCandidatePool'
    | 'commitSufficientStories'
    | 'renderEdition'
    | 'publishEdition'
    | 'markEditionRejected'
    | 'rollbackEdition'
    | 'discardSummary'
    | 'listHackerNewsArticleIds'
    | 'listThinExcerptArticleIds'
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
// Step 12: the web export, on the newsroom queue like the other edition
// activities but with its own proxy: its retries are the plan's bounded
// export retries (about 10 s initial backoff, ×2, 6 attempts), and its
// start-to-close covers four R2 PUTs of small objects. The failure type
// EditionNotPublished is non-retryable at the activity level already
// (ApplicationFailure.nonRetryable), so it is not listed here.
const exporter = proxyActivities<Pick<Activities, 'exportEdition'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '2 minutes',
  retry: {
    initialInterval: '10 seconds',
    backoffCoefficient: 2,
    maximumInterval: '5 minutes',
    maximumAttempts: 6,
  },
});
// Page excerpts: one fetch per thin-excerpt article, each its own activity so
// a slow or failing site is retried (429/5xx) and recorded on its own. Expected
// failures are returned outcomes; transient 429/5xx and unexpected extractor
// crashes throw. The 15 s fetch timeout sits well inside the 30 s activity timeout.
const pages = proxyActivities<Pick<Activities, 'enrichArticleExcerpt'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '30 seconds',
  retry: { initialInterval: '5 seconds', maximumAttempts: 2, nonRetryableErrorTypes: ['ArticleNotFound'] },
});
/** Page fetches in flight at once: polite to sites that several articles share (qbitai.com). */
const PAGE_FETCH_CONCURRENCY = 4;
/** Minimum stories required to publish a full 20-story edition before the circuit breaker rolls back. */
const DEFAULT_MIN_PUBLISHED_STORIES = 5;
const MIN_SURVIVAL_RATIO = 0.5;

const llm = proxyActivities<
  Pick<Activities, 'summarizeStory' | 'checkSummary' | 'discardSummary' | 'checkHackerNewsArticle' | 'checkVocabulary'>
>({
  taskQueue: 'llm',
  // Covers the slowest model chain (see the constant); heartbeats prove liveness meanwhile.
  startToCloseTimeout: LLM_ACTIVITY_TIMEOUT_MS,
  heartbeatTimeout: '30 seconds',
  scheduleToCloseTimeout: '3 hours',
  retry: { maximumAttempts: 3 },
});

export interface StoryWorkflowInput {
  storyId: number;
  promptVersion?: string;
}

export interface StoryWorkflowResult {
  storyId: number;
  /** Cards the vocabulary check kept out; absent for runs before the check. */
  droppedVocabulary?: DroppedVocabulary[];
}

/**
 * Step 8: one story's work as a child workflow of the edition — summarize, then a
 * self-check that the summary mentions only facts in the story's excerpts. If the
 * check fails, the story is re-summarized with the checker's problems as
 * feedback and checked again (up to two rewrites with cumulative feedback behind
 * `patched('story-second-rewrite')`, mirroring `episodeWorkflow`; histories
 * recorded before the patch replay with one rewrite). Exhausting the rewrites
 * fails the child, and the parent treats a failed child as a dropped story while
 * still publishing the edition. The child has its own history (workflow ID
 * `story-<storyId>`), so one story's attempts can be read on their own.
 */
export async function storyWorkflow(input: StoryWorkflowInput): Promise<StoryWorkflowResult> {
  const promptVersion = input.promptVersion ?? PROMPT_VERSION;
  try {
    await llm.summarizeStory({ storyId: input.storyId, promptVersion });
    let verdict = await llm.checkSummary({ storyId: input.storyId, promptVersion });
    if (!verdict.ok) {
      // Behind patched('story-second-rewrite'): histories recorded with one rewrite
      // replay with one; new runs get up to two rewrites with cumulative feedback
      // (2026-12-29 story-520, 2026-12-30 story-544: fixing check #1's fault
      // introduced a localized new slip on check #2 and killed a salvageable story).
      const rewrites = patched('story-second-rewrite') ? 2 : 1;
      const rejected = new Set<string>();
      for (let attempt = 0; attempt < rewrites && !verdict.ok; attempt++) {
        const earlier = [...rejected].filter((p) => !verdict.problems.includes(p));
        for (const p of verdict.problems) rejected.add(p);
        const feedback = [
          ...verdict.problems.map((p) => `- ${p}`),
          ...(earlier.length > 0
            ? ['', 'Rejected in an earlier draft too; do not bring any of these back:', ...earlier.map((p) => `- ${p}`)]
            : []),
        ].join('\n');
        await llm.summarizeStory({ storyId: input.storyId, promptVersion, feedback });
        verdict = await llm.checkSummary({ storyId: input.storyId, promptVersion });
      }
      if (!verdict.ok) {
        // The story is skipped: fail the child — the catch below discards the
        // rejected summary so the renderer leaves the story out, the parent
        // records the failure, and the edition still publishes without it.
        // ApplicationFailure, not a plain Error: in the TypeScript SDK a plain
        // error thrown from a workflow is an unhandled worker failure and the
        // workflow task retries forever (proven live in this step's proof run:
        // story-4 looped WorkflowTaskFailed until this was changed); an
        // ApplicationFailure completes the child as failed, as intended.
        throw ApplicationFailure.nonRetryable(
          `story ${input.storyId}: summary failed the fact check ${rewrites === 1 ? 'twice' : `${rewrites + 1} times`}: ${verdict.problems.join('; ')}`,
          'SummaryCheckFailed',
        );
      }
    }
    // Design Section 9, P1: the summary passed; now its vocabulary cards.
    // Behind the 'vocabulary-check' patch because it adds a command. A bad
    // card is dropped by the activity. A check that cannot run leaves its
    // cards unpublished and is reported, and the story is still published:
    // nothing about vocabulary may fail a story.
    if (!patched('vocabulary-check')) return { storyId: input.storyId };
    try {
      const { dropped } = await llm.checkVocabulary({ storyId: input.storyId, promptVersion });
      return { storyId: input.storyId, droppedVocabulary: dropped };
    } catch (err) {
      if (isCancellation(err)) throw err;
      return {
        storyId: input.storyId,
        droppedVocabulary: [
          { storyId: input.storyId, status: 'unchecked', reason: 'the vocabulary check did not complete' },
        ],
      };
    }
  } catch (err) {
    // Fail closed on every failure path, not just the double-check-failure
    // one: if summarize or check throws after its retries (model down, an
    // unparseable verdict), a stored summary may exist that never passed the
    // check — discard it so the renderer leaves the story out, exactly like
    // a story whose summarize kept failing before Step 8. The discard is
    // best-effort (its own retries run first); the original failure is what
    // fails the child.
    try {
      if (patched('discard-on-newsroom-queue')) {
        await CancellationScope.nonCancellable(() => io.discardSummary({ storyId: input.storyId, promptVersion }));
      } else {
        await llm.discardSummary({ storyId: input.storyId, promptVersion });
      }
    } catch (discardErr) {
      // Nothing better is available from inside the child; log so a leftover
      // rejected summary is visible, and still rethrow the original failure.
      log.warn('discardSummary failed; rejected summary may remain stored', {
        storyId: input.storyId,
        promptVersion,
        error: discardErr instanceof Error ? discardErr.message : String(discardErr),
      });
    }
    throw err;
  }
}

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
 *
 * LEARNING.md proposal 2 (2026-11-27): every story that is clustered but
 * not published is recorded in the result's `droppedStories` (storyId +
 * reason) — see the child call site below. Proposal 1 (no summary of an
 * empty source) lives in the `checkSummary` activity, not here.
 *
 * Step 12: after publishEdition, the edition is exported to the web
 * behind patched('export-edition'); the result gains exportStatus
 * ('exported' | 'failed') and an export failure never fails the run.
 * The rejected path returns before publish, so it never exports and its
 * result carries no exportStatus.
 *
 * Podcasts: when the input names `podcastLanguages`, one abandoned
 * `episodeWorkflow` child per language starts after the export, behind
 * patched('episode'); the result records which children started.
 *
 * Step 8: two patch gates keep in-flight editions safe across deploys —
 * 'story-workflows' (per-story work moves into child workflows) and
 * 'render-v2' (the edition Markdown gains a contents block). Once no
 * pre-patch run remained open, 'render-v2' was switched to `deprecatePatch`
 * in the same step; 'story-workflows' deliberately stays a `patched` gate
 * (see its call site for why). Both stay in the code until a later step
 * removes them.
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
    droppedStories: [],
  };
  let decision: 'approved' | 'rejected' | undefined;

  // Handlers are registered before the first await, so a client can query progress
  // (or be refused by a validator) from the moment the workflow starts.
  setHandler(progressQuery, () => ({
    ...state,
    missingSources: [...state.missingSources],
    droppedStories: [...state.droppedStories],
    ...(state.droppedVocabulary ? { droppedVocabulary: [...state.droppedVocabulary] } : {}),
    ...(state.pageExcerpts ? { pageExcerpts: { ...state.pageExcerpts } } : {}),
    ...(state.skippedCandidates ? { skippedCandidates: [...state.skippedCandidates] } : {}),
    ...(state.episodes ? { episodes: [...state.episodes] } : {}),
    ...(state.wakeWait ? { wakeWait: { ...state.wakeWait } } : {}),
  }));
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

  // Option 1A: if a closed-lid DarkWake started this run, wait on a durable
  // workflow timer (consuming zero DB locks, zero retries, and zero LLM queue
  // timeouts) until the lid is opened or an external display is attached.
  // The bound is wall-clock (scheduled start + the 12-hour catch-up window),
  // and a check that fails outright counts as "still asleep" (wake-gate.ts).
  if (patched('sustainable-wake-gate')) {
    await waitForSustainableWake(() => io.checkSustainableWake(), {
      pollMs: parseApprovalTimeoutMs(input.wakePollInterval ?? '5 minutes'),
      label: `Edition ${editionDate}`,
      onWait: (wait) => {
        state.stage = 'waiting-for-wake';
        state.wakeWait = wait;
      },
    });
  }

  // The circuit breaker's way out: roll the date back, then fail. Retryable
  // only when the rollback freed the date; a refused rollback (the date is
  // already published or rejected) would fail the same way on every retry.
  const failInsufficient = async (why: string): Promise<never> => {
    const { rolledBack } = await io.rollbackEdition({ editionDate });
    throw ApplicationFailure.create({
      type: 'InsufficientStories',
      nonRetryable: !rolledBack,
      message: `Edition ${editionDate}: ${why}; ${rolledBack ? 'rolled back for retry' : 'not rolled back: the date is already published or rejected'}`,
    });
  };

  let rendered: Awaited<ReturnType<typeof io.renderEdition>>;
  try {
    state.stage = 'fetching';
    const sources = await io.listSources();
    const fetched = await Promise.allSettled(sources.map((sourceId) => feeds.fetchFeed({ sourceId })));
    state.missingSources = sources.filter((_, i) => fetched[i]?.status === 'rejected');

    if (patched('hackernews-filter')) {
      const hnCandidateIds = await io.listHackerNewsArticleIds();
      await Promise.allSettled(hnCandidateIds.map((articleId) => llm.checkHackerNewsArticle({ articleId })));
    }

    state.stage = 'clustering';
    let storyIds: number[];
    const enrichThinBatch = async (thinIds: number[]) => {
      const counts: Record<string, number> = {};
      state.pageExcerpts = counts;
      const tally = (outcome: string) => {
        counts[outcome] = (counts[outcome] ?? 0) + 1;
      };
      for (let i = 0; i < thinIds.length; i += PAGE_FETCH_CONCURRENCY) {
        await Promise.allSettled(
          thinIds.slice(i, i + PAGE_FETCH_CONCURRENCY).map((articleId) =>
            pages.enrichArticleExcerpt({ articleId }).then(
              (r) => {
                if (r.outcome !== 'not-thin') tally(r.outcome);
              },
              () => tally('failed'),
            ),
          ),
        );
      }
    };

    if (patched('reserve-pool-selection')) {
      const pool = await io.selectCandidatePool({ editionDate });
      await enrichThinBatch(pool.thinArticleIds);
      const committed = await io.commitSufficientStories({ editionDate, poolGroups: pool.poolGroups });
      // The candidates the sufficiency gate kept out, for the progress query and the
      // morning report. (An array result is the pre-review activity's shape.)
      storyIds = Array.isArray(committed) ? committed : committed.storyIds;
      state.skippedCandidates = [...(pool.skipped ?? []), ...(Array.isArray(committed) ? [] : committed.skipped)];
      state.storiesTotal = storyIds.length;
    } else {
      storyIds = await io.clusterStories({ editionDate });
      state.storiesTotal = storyIds.length;
      if (patched('page-excerpts')) {
        const thinIds = await io.listThinExcerptArticleIds({ storyIds });
        await enrichThinBatch(thinIds);
      }
    }

    state.stage = 'summarizing';
    // The first story's root cause, for the breaker's message (a string only:
    // no command depends on it, so existing histories replay unchanged).
    let firstStoryFailure: string | undefined;
    if (patched('story-workflows')) {
      await Promise.allSettled(
        storyIds.map((storyId) =>
          executeChild(storyWorkflow, {
            workflowId: `story-${storyId}`,
            args: [{ storyId, promptVersion: PROMPT_VERSION }],
            parentClosePolicy: ParentClosePolicy.TERMINATE,
          }).then(
            (child) => {
              state.storiesDone++;
              if (child.droppedVocabulary) {
                state.droppedVocabulary ??= [];
                state.droppedVocabulary.push(...child.droppedVocabulary);
              }
            },
            (err: unknown) => {
              // The cause is a string computed from the failure, no command:
              // recorded histories replay unchanged (2026-12-29 story-520).
              const cause = storyDropCause(err);
              state.droppedStories.push({ storyId, reason: storyDropReasonForError(err), ...(cause ? { cause } : {}) });
              firstStoryFailure ??= storyFailureCause(err);
            },
          ),
        ),
      );
    } else {
      // Pre-Step-8 legacy branch, kept verbatim. Its outcomes stay
      // unrecorded, as they were when those histories ran.
      await Promise.allSettled(
        storyIds.map(async (storyId) => {
          await llm.summarizeStory({ storyId, promptVersion: PROMPT_VERSION });
          state.storiesDone++;
        }),
      );
    }

    // Minimum-story publication circuit breaker: never publish or export a 0-story
    // or sleep-decimated edition. Roll back clustered rows so retry recovers cleanly.
    // The minimum is never below one: a quiet window with nothing clustered
    // (every candidate already used, feeds answering 304) fails visibly instead
    // of publishing "_No stories today_" (2026-12-15/17/18).
    if (patched('edition-circuit-breaker')) {
      const minRequired = Math.max(
        1,
        input.minStories ?? Math.min(DEFAULT_MIN_PUBLISHED_STORIES, Math.ceil(storyIds.length * MIN_SURVIVAL_RATIO)),
      );
      if (state.storiesDone < minRequired) {
        await failInsufficient(
          storyIds.length === 0
            ? 'no stories were clustered (no unused candidate articles)'
            : `only ${state.storiesDone} of ${storyIds.length} stories passed (minimum ${minRequired})${firstStoryFailure ? `; the first failure: ${firstStoryFailure}` : ''}`,
        );
      }
    }

    state.stage = 'rendering';
    deprecatePatch('render-v2');
    rendered = await io.renderEdition({
      editionDate,
      missingSources: state.missingSources,
      layout: 'v2',
    });
    // The same gate on what was actually rendered, whatever storiesDone said:
    // an edition about to be published must hold at least one story.
    if (patched('edition-circuit-breaker') && rendered.storyCount === 0 && !rendered.alreadyPublished) {
      await failInsufficient('the rendered edition has no stories');
    }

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
        await io.markEditionRejected({ editionDate, reason: state.rejectionReason ?? '' });
        return { ...state, stage: 'rejected', storyCount: rendered.storyCount };
      }
    }
  } catch (err) {
    if (isCancellation(err) && patched('edition-circuit-breaker')) {
      try {
        await CancellationScope.nonCancellable(() => io.rollbackEdition({ editionDate }));
      } catch {
        // Best-effort: a failed rollback must not turn the cancellation into a
        // failure, which the schedule's workflow retry would run again.
      }
    }
    throw err;
  }

  state.stage = 'publishing';
  await io.publishEdition({ editionDate }); // does nothing if this date is already published
  state.stage = 'published';

  // Step 12: export the published edition to R2 for the site Worker.
  // Behind patched('export-edition'): histories recorded before this
  // deploy (the Step 4 fixture above all) end publishEdition → completed,
  // so the old branch — return right after publishing — is what they
  // replay. The export is a second, independent publish step: any
  // failure (its retries exhausted, or a non-retryable refusal) is
  // caught and recorded as exportStatus 'failed'; the workflow still
  // completes and publishing is never undone or blocked by it.
  // Cancellation is not a failure, though: it is rethrown, so a
  // cancelled run ends as Cancelled instead of completing 'failed'.
  let exportStatus: 'exported' | 'failed' | undefined;
  if (patched('export-edition')) {
    try {
      await exporter.exportEdition({ editionDate });
      exportStatus = 'exported';
    } catch (err) {
      if (isCancellation(err)) throw err;
      exportStatus = 'failed';
    }
  }

  // Podcasts (design Section 5.1): after the export, one child per requested
  // language. Only runs whose input names languages reach the patch gate, so
  // every earlier history replays unchanged. The parent waits only for each
  // child to start: with ABANDON the edition completes while the audio carries
  // on, and nothing about an episode can fail or delay the text edition.
  if (input.podcastLanguages?.length && patched('episode')) {
    const outcomes = await Promise.all(
      input.podcastLanguages.map(async (language): Promise<EpisodeOutcome> => {
        try {
          await startChild(episodeWorkflow, {
            workflowId: `episode-${editionDate}-${language}`,
            args: [{ editionDate, language }],
            parentClosePolicy: ParentClosePolicy.ABANDON,
            workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
          });
        } catch (err) {
          if (isCancellation(err)) throw err;
          // Already running or already made for this date: done.
          // By name: the SDK's workflow package does not export this class.
          if (!(err instanceof Error && err.name === 'WorkflowExecutionAlreadyStartedError')) {
            return { language, status: 'start-failed' };
          }
        }
        return { language, status: 'started' };
      }),
    );
    state.episodes = outcomes;
  }

  return { ...state, stage: 'published', storyCount: rendered.storyCount, exportStatus };
}

export { type DeepDiveResult, deepDiveWorkflow } from './deep-dive.ts';
export {
  type EpisodeWorkflowInput,
  type EpisodeWorkflowResult,
  episodeWorkflow,
  type WeeklyEpisodeInput,
  weeklyEpisodeWorkflow,
} from './episode.ts';

// ---------------------------------------------------------------------------
// Step 10: the news-desk entity workflow.
// ---------------------------------------------------------------------------

const desk = proxyActivities<Pick<Activities, 'scanWatchedTopics'>>({
  taskQueue: 'newsroom',
  startToCloseTimeout: '1 minute',
  retry: { maximumAttempts: 3 },
});

/**
 * One long-lived "news desk" (Step 10): it holds a watchlist of topics, and
 * whenever it is signalled to scan, an activity reads the published editions
 * in SQLite and the desk records the matching stories. Its whole state —
 * watchlist, matches, seen story IDs — is queryable at any time, and it is
 * carried across continue-as-new, which fires after `continueAfterEvents`
 * handled signals (default 25) so the history stays small no matter how long
 * the desk lives. Interpretation recorded in docs/plan-archive.md: the bullet asks for the
 * workflow, not a UI — a CLI or test-level client drives it; matches live in
 * workflow state (the query is the read API), not in a new table.
 */
export async function newsDeskWorkflow(input: NewsDeskInput = {}): Promise<void> {
  const threshold = input.continueAfterEvents ?? 25;
  const state: NewsDeskState = input.state ?? {
    topics: [],
    matches: [],
    seenStoryIds: [],
    eventsHandled: 0,
    generation: 0,
    lastScanMatches: null,
  };
  let scanRequested = false;

  setHandler(watchTopicSignal, (cmd) => {
    const topic = typeof cmd?.topic === 'string' ? cmd.topic.trim() : '';
    if (topic === '') return;
    const key = topic.toLowerCase();
    if (cmd.action === 'add') {
      if (!state.topics.some((t) => t.toLowerCase() === key)) state.topics.push(topic);
    } else if (cmd.action === 'remove') {
      state.topics = state.topics.filter((t) => t.toLowerCase() !== key);
    } else {
      return;
    }
    state.eventsHandled++;
  });
  setHandler(scanEditionsSignal, () => {
    scanRequested = true;
    state.eventsHandled++;
  });
  setHandler(newsDeskQuery, () => ({
    ...state,
    topics: [...state.topics],
    matches: [...state.matches],
    seenStoryIds: [...state.seenStoryIds],
  }));

  // The desk lives until terminated: wait for work, do it, and continue as
  // new once this run has handled its bounded share of signals.
  for (;;) {
    await condition(() => scanRequested || state.eventsHandled >= threshold);
    if (scanRequested) {
      scanRequested = false;
      const found = await desk.scanWatchedTopics({
        topics: [...state.topics],
        excludeStoryIds: [...state.seenStoryIds],
      });
      for (const match of found) {
        if (!state.seenStoryIds.includes(match.storyId)) state.seenStoryIds.push(match.storyId);
        state.matches.push(match);
      }
      state.lastScanMatches = found.length;
    }
    // A scan signal that arrived while the scan above was running sets
    // scanRequested again; it must run before continue-as-new, because the
    // pending flag is workflow-local and would be lost across the handoff.
    if (state.eventsHandled >= threshold && !scanRequested) {
      await continueAsNew<typeof newsDeskWorkflow>({
        continueAfterEvents: threshold,
        state: { ...state, eventsHandled: 0, generation: state.generation + 1 },
      });
    }
  }
}

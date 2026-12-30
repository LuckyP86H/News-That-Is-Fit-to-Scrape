// What Cicada made, missed or failed on each day of a date range (plan Next 4,
// "Dependable mornings"): one record per edition date, newest first, shared by
// `pnpm status`, the morning check and the console.
//
// The database is the base: it keeps editions, stories, summaries, episodes and
// every model and speech call for good. Temporal keeps a finished run only for
// its namespace retention (24 hours on the local dev server), so it is asked
// only for what the database cannot know (a run in progress, why a run ended
// without an edition, the schedule) through a `RunLookup` the caller passes
// in. Read-only: nothing here writes, starts or signals anything.
import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { DailyEditionResult, EditionProgress, EditionRetry, StoryDropReason, WakeWait } from '../contracts.ts';
import {
  DAILY_EDITION_SCHEDULE_ID,
  type EditionDate,
  type EditionStage,
  editionDateForInstant,
  isWeekendDate,
  parseEditionDate,
} from '../edition.ts';
import { PODCAST_LANGUAGES, type PodcastLanguage } from '../episode.ts';
import type { Db } from './index.ts';
import * as schema from './schema.ts';

/** Which start path produced a run: a person (console, CLI) or the daily schedule. */
export type RunSource = 'manual' | 'scheduled';

/** What Temporal still knows about the run that owns one date's edition. */
export type EditionRunFacts =
  /**
   * `progress` is absent when no worker answered the progress query in time;
   * `retry` is set instead when the run is waiting out a workflow retry's backoff.
   */
  | { state: 'running'; workflowId: string; source: RunSource; progress?: EditionProgress; retry?: EditionRetry }
  | { state: 'completed'; workflowId: string; source: RunSource; result: DailyEditionResult }
  /** Failed, terminated, timed out or cancelled. `status` is Temporal's name, e.g. 'FAILED'. */
  | { state: 'ended'; workflowId: string; source: RunSource; status: string; message?: string };

/** What Temporal still knows about one podcast language's episode run for a date. */
export type EpisodeRunFacts =
  | { state: 'running' }
  | { state: 'completed' }
  | { state: 'ended'; status: string; message?: string };

/** The daily edition schedule, as Temporal describes it now. */
export interface ScheduleFacts {
  paused: boolean;
  note?: string;
  createdAt: Date;
  /**
   * The schedule's latest firings, oldest first: when each slot was due and when
   * its run started. The schedule keeps these after the runs themselves expire,
   * but only the most recent few.
   */
  recentActions: { scheduledAt: Date; takenAt: Date; workflowId: string }[];
  nextActionTimes: Date[];
  /** Slots skipped because the server was down for longer than the catch-up window. */
  missedCatchupWindow: number;
  /** Slots skipped because the previous run was still going. */
  skippedOverlap: number;
}

/**
 * What only Temporal knows, asked per date. The worker implements it with its
 * Temporal client (apps/worker/src/edition-runs.ts); tests pass a fake.
 */
export interface RunLookup {
  /**
   * The run that owns a date's edition (manual first, then scheduled), while Temporal still holds it.
   * `fallbackScheduledWorkflowId` lets callers bypass visibility-index lag right after a catch-up slot fires.
   */
  editionRun(date: EditionDate, fallbackScheduledWorkflowId?: string): Promise<EditionRunFacts | undefined>;
  /** One language's episode run for a date, while Temporal still holds it. */
  episodeRun(date: EditionDate, language: PodcastLanguage): Promise<EpisodeRunFacts | undefined>;
  /** The daily edition schedule; undefined when it does not exist. */
  schedule(): Promise<ScheduleFacts | undefined>;
}

/** Why a date has neither an edition nor a run. */
export type NoRunReason =
  /** Today, and the schedule's slot is still ahead. */
  | 'not-due'
  /** The daily schedule does not run on this day of the week (weekends). */
  | 'not-scheduled'
  /** The schedule is paused now (Temporal cannot say whether it was paused then). */
  | 'paused'
  /** The slot came before the daily schedule was created. */
  | 'before-schedule'
  /** There is no daily schedule. */
  | 'no-schedule'
  /**
   * The slot has passed but the schedule has not acted on it yet (it is still among the next action
   * times): the Mac slept through the slot, and the schedule still owes a catch-up run.
   */
  | 'overdue'
  /** The schedule's recent firings cover the date and it never fired: the Mac was off or asleep past the catch-up window. */
  | 'not-started'
  /** Temporal was not asked or could not be reached. */
  | 'temporal-unavailable'
  /** The date is older than the schedule's kept firings, so Temporal no longer knows whether it ran. */
  | 'unknown';

export type EditionOutcome =
  /**
   * `exportPending` is set while the run that published it is still going: whether the web
   * export worked is not known until it ends (publishEdition runs before exportEdition).
   */
  | {
      kind: 'published';
      stories: number;
      clustered: number;
      exportStatus?: 'exported' | 'failed';
      exportPending?: true;
    }
  | { kind: 'rejected'; reason: string | null; clustered: number }
  /** Rendered but never published, and no run is going any more. */
  | { kind: 'draft'; clustered: number }
  /**
   * `progress` is absent when no worker answered: the run cannot move until one polls again.
   * `retry` is set when the last attempt failed and Temporal starts the next one later.
   */
  | {
      kind: 'running';
      progress?: { stage: EditionStage; storiesDone: number; storiesTotal: number; wakeWait?: WakeWait };
      retry?: EditionRetry;
    }
  /**
   * The run ended without publishing. `status` is Temporal's close status; it
   * is absent when only the schedule remembers the run, its details expired.
   */
  | { kind: 'failed'; status?: string; message?: string }
  | { kind: 'no-run'; why: NoRunReason };

export type PodcastOutcome =
  | { kind: 'ready'; durationSeconds?: number }
  | { kind: 'failed'; reason: string }
  | { kind: 'running' }
  | { kind: 'none' };

/** Stories clustered for the edition but not published, by reason. */
export interface DropGroup {
  reason: StoryDropReason;
  storyIds: number[];
  /**
   * The group's distinct causes, most stories first (ties by text), when the
   * run recorded them (2026-12-29 story-520); absent for older runs and for
   * drops inferred from the call log, which keeps no error text.
   */
  causes?: DropCause[];
}

export interface DropCause {
  cause: string;
  storyIds: number[];
}

export interface DaySpend {
  /** Text model calls at the list prices given, in USD. */
  textUsd: number;
  /** Speech calls as recorded for the monthly cap (`tts_calls.costUsd`), in USD. */
  speechUsd: number;
  /** Tokens of text models that have no price, by model. */
  unpriced: { model: string; tokens: number }[];
}

export interface DayStatus {
  date: EditionDate;
  edition: EditionOutcome;
  /** The run Temporal or the schedule still knows for this date. */
  run?: { source: RunSource; workflowId: string };
  /** A scheduled run that started more than five minutes after its slot (the Mac woke late, then caught up). */
  lateStart?: { scheduledAt: Date; takenAt: Date };
  podcasts: Record<PodcastLanguage, PodcastOutcome>;
  drops: DropGroup[];
  spend: DaySpend;
}

export interface StatusReport {
  from: EditionDate;
  to: EditionDate;
  timeZone: string;
  /** Newest first. */
  days: DayStatus[];
  /** Whether a RunLookup was given. */
  temporalAsked: boolean;
  /** The first error Temporal answered with; the report then rests on the database alone. */
  temporalError?: string;
  schedule?: ScheduleFacts;
}

/** USD per million tokens, keyed by the model name `llm_calls` records. */
export type TextPrices = Readonly<Record<string, { usdPerMillionInput: number; usdPerMillionOutput: number }>>;

export interface StatusOptions {
  db: Db;
  from: EditionDate;
  to: EditionDate;
  timeZone: string;
  prices: TextPrices;
  /** Omit to report from the database alone. */
  runs?: RunLookup;
  /** Current instant for distinguishing upcoming (`not-due`) from overdue (`overdue`) slots; defaults to `new Date()`. */
  now?: Date;
}

/** A scheduled run counts as late when it started this long after its slot. */
const LATE_START_MS = 5 * 60_000;

function errorMessage(err: unknown): string {
  let message = err instanceof Error ? err.message : String(err);
  let cur: unknown = err;
  while (cur instanceof Error) {
    message = cur.message;
    cur = cur.cause;
  }
  return message;
}

/** Every date from `from` to `to`, newest first. */
export function datesBetween(from: EditionDate, to: EditionDate): EditionDate[] {
  const dates: EditionDate[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  for (let t = Date.parse(`${to}T00:00:00Z`); t >= start; t -= 86_400_000) {
    dates.push(parseEditionDate(new Date(t).toISOString().slice(0, 10)));
  }
  return dates;
}

/** The date `days` days before (negative: after) an edition date. */
export function shiftDate(date: EditionDate, days: number): EditionDate {
  return parseEditionDate(new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10));
}

/**
 * The edition date a model call was made for: its story's date; else the date
 * in its edition or episode workflow ID; else the date of the call itself.
 */
export function editionDateOfCall(
  call: { storyDate: string | null; workflowId: string | null; createdAt: string },
  timeZone: string,
): string {
  if (call.storyDate) return call.storyDate;
  const id = call.workflowId ?? '';
  // A weekly episode (`episode-week-<last day>-<lang>`) counts on its week's last day.
  const dated = /^(?:edition|episode)-(?:week-)?(\d{4}-\d{2}-\d{2})(?:-|$)/.exec(id);
  if (dated?.[1]) return dated[1];
  // A schedule names each run `<schedule>-workflow-<scheduled time>`.
  const prefix = `${DAILY_EDITION_SCHEDULE_ID}-workflow-`;
  if (id.startsWith(prefix)) {
    const slot = new Date(id.slice(prefix.length));
    if (!Number.isNaN(slot.getTime())) return editionDateForInstant(slot, timeZone);
  }
  return editionDateForInstant(new Date(call.createdAt), timeZone);
}

/**
 * Why each clustered story without a summary was dropped, from the model-call
 * log. A story is published exactly when it has a summary; the workflow
 * discards the summary of every story it drops. If the story's last model call
 * answered, nothing failed at the provider, so the check rejected the summary:
 * 'summary-check-failed'. If it errored (or none was made), 'failed'. The
 * workflow's own list is better and is used while Temporal still holds the run.
 */
function inferredDrops(db: Db, from: EditionDate, to: EditionDate): Map<string, DropGroup[]> {
  // Joins, not correlated subqueries: inside a `sql` template drizzle leaves
  // column names unqualified, and a subquery's "id" would mean its own table's.
  const unpublished = db
    .select({ storyId: schema.stories.id, date: schema.stories.editionDate })
    .from(schema.stories)
    .leftJoin(schema.summaries, eq(schema.summaries.storyId, schema.stories.id))
    .where(
      and(gte(schema.stories.editionDate, from), lte(schema.stories.editionDate, to), isNull(schema.summaries.storyId)),
    )
    .orderBy(asc(schema.stories.id))
    .all();
  if (unpublished.length === 0) return new Map();
  const lastCallOk = new Map<number, boolean>();
  const calls = db
    .select({ storyId: schema.llmCalls.storyId, ok: schema.llmCalls.ok })
    .from(schema.llmCalls)
    .where(
      inArray(
        schema.llmCalls.storyId,
        unpublished.map((s) => s.storyId),
      ),
    )
    .orderBy(asc(schema.llmCalls.id))
    .all();
  for (const call of calls) if (call.storyId !== null) lastCallOk.set(call.storyId, call.ok);
  const byDate = new Map<string, DroppedStoryRow[]>();
  for (const { storyId, date } of unpublished) {
    const reason: StoryDropReason = lastCallOk.get(storyId) ? 'summary-check-failed' : 'failed';
    byDate.set(date, [...(byDate.get(date) ?? []), { storyId, reason }]);
  }
  return new Map([...byDate].map(([date, dropped]) => [date, groupDrops(dropped)]));
}

/**
 * The run's drops minus any story that has a summary now: `story:backfill`
 * added it after the run ended (2026-12-29 story-520), and the run's own list
 * never changes. Shared by `pnpm status`, `edition:report` and the console,
 * so all three stop listing a backfilled story as dropped.
 */
export function stillDropped<T extends { storyId: number }>(db: Db, dropped: readonly T[]): T[] {
  if (dropped.length === 0) return [];
  const summarized = new Set(
    db
      .select({ storyId: schema.summaries.storyId })
      .from(schema.summaries)
      .where(
        inArray(
          schema.summaries.storyId,
          dropped.map((d) => d.storyId),
        ),
      )
      .all()
      .map((r) => r.storyId),
  );
  return dropped.filter((d) => !summarized.has(d.storyId));
}

interface DroppedStoryRow {
  storyId: number;
  reason: StoryDropReason;
  cause?: string;
}

/**
 * Drops grouped by reason, largest group first (ties by reason), story IDs
 * ascending; each group lists its distinct causes when the rows carry them.
 */
export function groupDrops(dropped: readonly DroppedStoryRow[]): DropGroup[] {
  const groups = new Map<StoryDropReason, DroppedStoryRow[]>();
  for (const d of dropped) groups.set(d.reason, [...(groups.get(d.reason) ?? []), d]);
  return [...groups]
    .map(([reason, rows]): DropGroup => {
      const storyIds = rows.map((r) => r.storyId).sort((a, b) => a - b);
      const byCause = new Map<string, number[]>();
      for (const r of rows) if (r.cause) byCause.set(r.cause, [...(byCause.get(r.cause) ?? []), r.storyId]);
      const causes = [...byCause]
        .map(([cause, ids]) => ({ cause, storyIds: ids.sort((a, b) => a - b) }))
        .sort((a, b) => b.storyIds.length - a.storyIds.length || a.cause.localeCompare(b.cause));
      return causes.length > 0 ? { reason, storyIds, causes } : { reason, storyIds };
    })
    .sort((a, b) => b.storyIds.length - a.storyIds.length || a.reason.localeCompare(b.reason));
}

function spendByDate(
  db: Db,
  from: EditionDate,
  to: EditionDate,
  timeZone: string,
  prices: TextPrices,
): Map<string, DaySpend> {
  const spend = new Map<string, DaySpend>();
  const day = (date: string): DaySpend => {
    let s = spend.get(date);
    if (!s) {
      s = { textUsd: 0, speechUsd: 0, unpriced: [] };
      spend.set(date, s);
    }
    return s;
  };
  // A call is made on or after its edition date's morning, so calls older than
  // two days before the range cannot belong to it.
  const since = new Date(Date.parse(`${from}T00:00:00Z`) - 2 * 86_400_000).toISOString();
  const calls = db
    .select({
      storyDate: schema.stories.editionDate,
      workflowId: schema.llmCalls.workflowId,
      createdAt: schema.llmCalls.createdAt,
      model: schema.llmCalls.model,
      inputTokens: schema.llmCalls.inputTokens,
      outputTokens: schema.llmCalls.outputTokens,
    })
    .from(schema.llmCalls)
    .leftJoin(schema.stories, eq(schema.stories.id, schema.llmCalls.storyId))
    .where(gte(schema.llmCalls.createdAt, since))
    .all();
  for (const call of calls) {
    const date = editionDateOfCall(call, timeZone);
    if (date < from || date > to) continue;
    const input = call.inputTokens ?? 0;
    const output = call.outputTokens ?? 0;
    const price = prices[call.model];
    const s = day(date);
    if (price) {
      s.textUsd += (input * price.usdPerMillionInput + output * price.usdPerMillionOutput) / 1e6;
    } else if (input + output > 0) {
      const held = s.unpriced.find((u) => u.model === call.model);
      if (held) held.tokens += input + output;
      else s.unpriced.push({ model: call.model, tokens: input + output });
    }
  }
  const speech = db
    .select({ date: schema.ttsCalls.date, usd: sql<number>`coalesce(sum(${schema.ttsCalls.costUsd}), 0)` })
    .from(schema.ttsCalls)
    .where(and(gte(schema.ttsCalls.date, from), lte(schema.ttsCalls.date, to)))
    .groupBy(schema.ttsCalls.date)
    .all();
  for (const { date, usd } of speech) day(date).speechUsd = usd;
  return spend;
}

export interface MonthSpend {
  /** The calendar month (UTC), `YYYY-MM`: the month the speech cap counts. */
  month: string;
  /** Text model calls this month at the list prices given, in USD. */
  textUsd: number;
  /** Speech calls this month, as the monthly cap counts them, in USD. */
  speechUsd: number;
  /** Tokens of text models that have no price, by model. */
  unpriced: { model: string; tokens: number }[];
}

/**
 * Text and speech spend in the calendar month (UTC) of `now`, counted the way
 * the speech cap counts (`monthSpendUsd` in the worker): by when the call was
 * made. The speech cap guards speech only; this puts text beside it.
 */
export function monthSpend(db: Db, now: Date, prices: TextPrices): MonthSpend {
  const month = now.toISOString().slice(0, 7);
  const result: MonthSpend = { month, textUsd: 0, speechUsd: 0, unpriced: [] };
  const calls = db
    .select({
      model: schema.llmCalls.model,
      input: sql<number>`coalesce(sum(${schema.llmCalls.inputTokens}), 0)`,
      output: sql<number>`coalesce(sum(${schema.llmCalls.outputTokens}), 0)`,
    })
    .from(schema.llmCalls)
    .where(sql`${schema.llmCalls.createdAt} like ${`${month}%`}`)
    .groupBy(schema.llmCalls.model)
    .all();
  for (const { model, input, output } of calls) {
    const price = prices[model];
    if (price) result.textUsd += (input * price.usdPerMillionInput + output * price.usdPerMillionOutput) / 1e6;
    else if (input + output > 0) result.unpriced.push({ model, tokens: input + output });
  }
  const speech = db
    .select({ usd: sql<number>`coalesce(sum(${schema.ttsCalls.costUsd}), 0)` })
    .from(schema.ttsCalls)
    .where(sql`${schema.ttsCalls.createdAt} like ${`${month}%`}`)
    .get();
  result.speechUsd = speech?.usd ?? 0;
  return result;
}

/**
 * The latest recent firing of the schedule whose slot falls on a date, if it kept one. A manual
 * trigger (`temporal schedule trigger`) after a failed morning adds a second firing that day; the
 * later one owns the date, so it is the one a Visibility-lag fallback must describe.
 */
function actionFor(schedule: ScheduleFacts | undefined, date: EditionDate, timeZone: string) {
  return schedule?.recentActions.findLast((a) => editionDateForInstant(a.scheduledAt, timeZone) === date);
}

/** Why a date has no edition and Temporal holds no run for it. */
function noRunReason(
  date: EditionDate,
  schedule: ScheduleFacts | undefined,
  temporalAnswered: boolean,
  timeZone: string,
  now: Date,
): NoRunReason {
  if (!temporalAnswered) return 'temporal-unavailable';
  if (!schedule) return 'no-schedule';
  if (
    schedule.nextActionTimes.some((t) => t.getTime() > now.getTime() && editionDateForInstant(t, timeZone) === date)
  ) {
    return 'not-due';
  }
  if (schedule.paused) {
    if (date <= editionDateForInstant(schedule.createdAt, timeZone)) return 'before-schedule';
    if (isWeekendDate(date)) return 'not-scheduled';
    return 'paused';
  }
  // Right after wake, an overdue slot still sits in nextActionTimes until Temporal's scheduler
  // processes it — 161 ms on 2026-12-15, 33 minutes of DarkWakes on 2026-12-14. The schedule
  // still owes its catch-up run, so this is neither not-due (the morning check exited with "a
  // good morning") nor not-started (a short grace, then a false "did not start a run").
  if (
    schedule.nextActionTimes.some((t) => t.getTime() <= now.getTime() && editionDateForInstant(t, timeZone) === date)
  ) {
    return 'overdue';
  }
  if (date <= editionDateForInstant(schedule.createdAt, timeZone)) return 'before-schedule';
  if (isWeekendDate(date)) return 'not-scheduled';
  // The schedule keeps only its latest firings: a date older than all of them
  // may have fired and been forgotten.
  const oldest = schedule.recentActions[0];
  if (oldest && editionDateForInstant(oldest.scheduledAt, timeZone) < date) return 'not-started';
  if (schedule.recentActions.length === 0) return 'not-started';
  return 'unknown';
}

/**
 * The status of every date from `from` to `to`, newest first. Temporal errors
 * never fail the report: the first one is returned in `temporalError` and the
 * rest of the report rests on the database alone.
 */
export async function dailyStatus(options: StatusOptions): Promise<StatusReport> {
  const { db, from, to, timeZone, prices, runs, now = new Date() } = options;
  const report: StatusReport = { from, to, timeZone, days: [], temporalAsked: runs !== undefined };
  const ask = async <T>(question: () => Promise<T>): Promise<T | undefined> => {
    if (!runs || report.temporalError !== undefined) return undefined;
    try {
      return await question();
    } catch (err) {
      report.temporalError = errorMessage(err);
      return undefined;
    }
  };

  const editions = new Map(
    db
      .select()
      .from(schema.editions)
      .where(and(gte(schema.editions.date, from), lte(schema.editions.date, to)))
      .all()
      .map((row) => [row.date, row]),
  );
  const clustered = new Map(
    db
      .select({ date: schema.stories.editionDate, n: sql<number>`count(*)` })
      .from(schema.stories)
      .where(and(gte(schema.stories.editionDate, from), lte(schema.stories.editionDate, to)))
      .groupBy(schema.stories.editionDate)
      .all()
      .map(({ date, n }) => [date, n]),
  );
  const episodes = db
    .select()
    .from(schema.episodes)
    .where(and(gte(schema.episodes.date, from), lte(schema.episodes.date, to)))
    .all();
  const drops = inferredDrops(db, from, to);
  const spend = spendByDate(db, from, to, timeZone, prices);

  report.schedule = await ask(() => runs?.schedule() ?? Promise.resolve(undefined));

  for (const date of datesBetween(from, to)) {
    const row = editions.get(date);
    const action = actionFor(report.schedule, date, timeZone);
    const run = await ask(() => runs?.editionRun(date, action?.workflowId) ?? Promise.resolve(undefined));
    const n = clustered.get(date) ?? 0;

    let edition: EditionOutcome;
    if (row?.status === 'published') {
      edition = {
        kind: 'published',
        stories: row.storyCount,
        clustered: n,
        ...(run?.state === 'completed' && run.result.exportStatus ? { exportStatus: run.result.exportStatus } : {}),
        ...(run?.state === 'running' ? { exportPending: true as const } : {}),
      };
    } else if (row?.status === 'rejected') {
      edition = { kind: 'rejected', reason: row.rejectionReason, clustered: n };
    } else if (run?.state === 'running') {
      const { progress, retry } = run;
      edition = retry
        ? { kind: 'running', retry }
        : progress
          ? {
              kind: 'running',
              progress: {
                stage: progress.stage,
                storiesDone: progress.storiesDone,
                storiesTotal: progress.storiesTotal,
                ...(progress.wakeWait ? { wakeWait: progress.wakeWait } : {}),
              },
            }
          : { kind: 'running' };
    } else if (run?.state === 'ended') {
      edition = { kind: 'failed', status: run.status, ...(run.message ? { message: run.message } : {}) };
    } else if (row?.status === 'draft') {
      edition = { kind: 'draft', clustered: n };
    } else if (run?.state === 'completed') {
      // Completed but its row is not (yet) visible: trust the run's own result.
      edition =
        run.result.stage === 'published'
          ? { kind: 'published', stories: run.result.storyCount, clustered: run.result.storiesTotal }
          : { kind: 'rejected', reason: run.result.rejectionReason ?? null, clustered: run.result.storiesTotal };
    } else if (action) {
      // The schedule fired for this date, yet there is no edition and the run has
      // expired from Temporal: it ended before rendering.
      edition = { kind: 'failed' };
    } else {
      edition = {
        kind: 'no-run',
        why: noRunReason(
          date,
          report.schedule,
          runs !== undefined && report.temporalError === undefined,
          timeZone,
          now,
        ),
      };
    }

    const podcasts = {} as Record<PodcastLanguage, PodcastOutcome>;
    for (const language of PODCAST_LANGUAGES) {
      const stored = episodes.find((e) => e.date === date && e.language === language);
      // Only an episode the database does not show as ready needs Temporal: a
      // rerun of a failed episode is running under the same workflow ID.
      const episodeRun =
        stored?.status === 'ready'
          ? undefined
          : await ask(() => runs?.episodeRun(date, language) ?? Promise.resolve(undefined));
      if (episodeRun?.state === 'running') podcasts[language] = { kind: 'running' };
      else if (stored?.status === 'ready') {
        podcasts[language] = {
          kind: 'ready',
          ...(stored.meta?.durationSeconds ? { durationSeconds: stored.meta.durationSeconds } : {}),
        };
      } else if (stored?.status === 'failed') podcasts[language] = { kind: 'failed', reason: stored.reason };
      else if (episodeRun?.state === 'ended') {
        podcasts[language] = { kind: 'failed', reason: episodeRun.message ?? episodeRun.status.toLowerCase() };
      } else podcasts[language] = { kind: 'none' };
    }

    // The run's own list is exact; without it, infer from the call log. A run
    // in progress has not decided yet, and a failed run dropped nothing.
    const fromRun = run?.state === 'completed' ? run.result : run?.state === 'running' ? run.progress : undefined;
    const dayDrops =
      edition.kind === 'failed' || edition.kind === 'no-run'
        ? []
        : fromRun?.droppedStories
          ? groupDrops(stillDropped(db, fromRun.droppedStories))
          : edition.kind === 'running'
            ? []
            : (drops.get(date) ?? []);

    const lateStart =
      action && action.takenAt.getTime() - action.scheduledAt.getTime() > LATE_START_MS
        ? { scheduledAt: action.scheduledAt, takenAt: action.takenAt }
        : undefined;
    const runRef = run
      ? { source: run.source, workflowId: run.workflowId }
      : action
        ? { source: 'scheduled' as const, workflowId: action.workflowId }
        : undefined;

    report.days.push({
      date,
      edition,
      ...(runRef ? { run: runRef } : {}),
      ...(lateStart ? { lateStart } : {}),
      podcasts,
      drops: dayDrops,
      spend: spend.get(date) ?? { textUsd: 0, speechUsd: 0, unpriced: [] },
    });
  }
  return report;
}

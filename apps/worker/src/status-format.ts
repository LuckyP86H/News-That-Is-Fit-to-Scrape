// Pure wording for `pnpm status` and the morning check: it takes the report
// `dailyStatus` (@newsroom/core/db) builds and returns the exact lines printed
// or notified, so it is testable without a database or Temporal. Drop reasons
// use the console panel's labels (apps/console/lib/progress.ts) and
// edition:report's (edition-report-format.ts); keep the three in sync.
import {
  type EditionRetry,
  editionDateForInstant,
  retryText,
  type StoryDropReason,
  wakeWaitText,
} from '@newsroom/core';
import type { DayStatus, DropGroup, MonthSpend, NoRunReason, ScheduleFacts, StatusReport } from '@newsroom/core/db';

/** Human-readable label for one drop reason — mirrors `droppedStoryReasonLabel` in apps/console/lib/progress.ts. */
function dropReasonLabel(reason: StoryDropReason): string {
  switch (reason) {
    case 'summary-check-failed':
      return 'summary check failed';
    case 'failed':
      return 'failed';
  }
}

/** One line of untrusted text, cut to `max` characters. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function usd(amount: number): string {
  if (amount === 0) return '$0';
  if (amount < 0.01) return '<$0.01';
  return `$${amount.toFixed(2)}`;
}

/** The retry facts with the last failure's message cut to one line of `max` characters. */
export function clippedRetry(retry: EditionRetry, max: number): EditionRetry {
  return retry.message ? { ...retry, message: clip(retry.message, max) } : retry;
}

function clock(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    instant,
  );
}

function minutesAndSeconds(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** What a day without an edition or a run shows, e.g. `no run: the daily schedule is paused`. */
export function noRunText(why: NoRunReason): string {
  switch (why) {
    case 'not-due':
      return 'not due yet';
    case 'not-scheduled':
      return 'no edition scheduled (weekend)';
    case 'paused':
      return 'no run: the daily schedule is paused';
    case 'before-schedule':
      return 'no run: before the daily schedule existed';
    case 'no-schedule':
      return 'no run: there is no daily schedule (pnpm schedule:upsert creates it)';
    case 'overdue':
      return 'no run yet: the slot has passed and the schedule still owes its catch-up run (the Mac was asleep)';
    case 'not-started':
      return 'no run: the schedule never started it (the Mac off or asleep past the catch-up window, or the schedule paused then)';
    case 'temporal-unavailable':
      return 'no edition, and Temporal could not be asked whether it ran';
    case 'unknown':
      return 'no edition, and Temporal no longer remembers whether it ran';
  }
}

/** The morning check's sentence for a day with no edition and no run; empty when the slot is still ahead. */
function noEditionProblem(why: NoRunReason): string {
  switch (why) {
    case 'not-due':
    case 'not-scheduled':
      return '';
    case 'paused':
    case 'no-schedule':
      // The schedule problem says why.
      return 'No edition today.';
    case 'before-schedule':
      return 'No edition today: the daily schedule did not exist yet.';
    case 'overdue':
      return 'No edition today: the schedule still has not started the catch-up run for the slot the Mac slept through.';
    case 'not-started':
      return 'No edition today: the schedule did not start a run.';
    case 'temporal-unavailable':
    case 'unknown':
      return 'No edition today.';
  }
}

/** The status line's clip for one cause: `edition:report` prints it whole. */
const STATUS_CAUSE_MAX = 160;

/**
 * Why a reason group was dropped: its most common cause, e.g. `story 520:
 * summary failed the fact check twice: …; 1 other cause`. `edition:report`
 * lists every story's cause in full. 2026-12-29: story-520 was reported as
 * "summary check failed" with nothing about what the checker found.
 */
function groupCauseText(group: DropGroup): string {
  const [first, ...others] = group.causes ?? [];
  if (!first) return '';
  const who = `${first.storyIds.length === 1 ? 'story' : 'stories'} ${first.storyIds.join(', ')}`;
  const cause = clip(first.cause, STATUS_CAUSE_MAX);
  const more = others.length > 0 ? `; ${others.length} other ${others.length === 1 ? 'cause' : 'causes'}` : '';
  return ` (${who}: ${cause}${more})`;
}

/**
 * e.g. `dropped 2: 1 summary check failed (story 13: …), 1 failed (story 19: summarizeStory: …)`;
 * empty when nothing was dropped.
 */
export function dropsText(drops: readonly DropGroup[]): string {
  const total = drops.reduce((n, g) => n + g.storyIds.length, 0);
  if (total === 0) return '';
  const groups =
    drops.length === 1 && drops[0]
      ? `${dropReasonLabel(drops[0].reason)}${groupCauseText(drops[0])}`
      : drops.map((g) => `${g.storyIds.length} ${dropReasonLabel(g.reason)}${groupCauseText(g)}`).join(', ');
  return `dropped ${total}: ${groups}`;
}

function editionText(day: DayStatus, timeZone: string): string {
  const e = day.edition;
  switch (e.kind) {
    case 'published': {
      const of = e.clustered >= e.stories && e.clustered > 0 ? ` of ${e.clustered}` : '';
      const exported =
        e.exportStatus === 'failed' ? ' · web export FAILED' : e.exportPending ? ' · web export pending' : '';
      return `published ${e.stories}${of} ${e.stories === 1 && !of ? 'story' : 'stories'}${exported}`;
    }
    case 'rejected':
      return `rejected${e.reason ? `: ${clip(e.reason, 80)}` : ''}`;
    case 'draft':
      return 'rendered but not published, and no run is going';
    case 'running':
      if (e.retry) {
        return retryText(clippedRetry(e.retry, 120), timeZone);
      }
      if (e.progress?.stage === 'waiting-for-wake' && e.progress.wakeWait) {
        return wakeWaitText(e.progress.wakeWait, timeZone);
      }
      return e.progress
        ? `running: ${e.progress.stage}, ${e.progress.storiesDone} of ${e.progress.storiesTotal} stories done`
        : 'running, but no worker answered the progress query';
    case 'failed':
      return e.status
        ? `run ${e.status.toLowerCase().replaceAll('_', ' ')}`
        : 'run ended without an edition (its details have expired from Temporal)';
    case 'no-run':
      return noRunText(e.why);
  }
}

function podcastText(day: DayStatus): string {
  const parts: string[] = [];
  for (const [language, p] of Object.entries(day.podcasts)) {
    if (p.kind === 'ready') {
      parts.push(`${language} ready${p.durationSeconds ? ` ${minutesAndSeconds(p.durationSeconds)}` : ''}`);
    } else if (p.kind !== 'none') {
      parts.push(`${language} ${p.kind}`);
    }
  }
  return parts.length > 0 ? `podcast ${parts.join(', ')}` : '';
}

function spendText(day: DayStatus): string {
  const { textUsd, speechUsd, unpriced } = day.spend;
  if (textUsd === 0 && speechUsd === 0 && unpriced.length === 0) return '';
  const unpricedText = unpriced
    .map((u) => ` + ${u.tokens.toLocaleString('en-US')} ${u.model} tokens unpriced`)
    .join('');
  return `text ${usd(textUsd)}${unpricedText}, speech ${usd(speechUsd)}`;
}

/** The detail lines under a day: why the run or an episode failed. */
function detailLines(day: DayStatus): string[] {
  const details: string[] = [];
  if (day.edition.kind === 'failed' && day.edition.message) details.push(`edition: ${clip(day.edition.message, 200)}`);
  for (const [language, p] of Object.entries(day.podcasts)) {
    if (p.kind === 'failed') details.push(`${language} podcast: ${clip(p.reason, 200)}`);
  }
  return details;
}

/** The whole line for one day, without its date. */
export function dayText(day: DayStatus, timeZone: string): string {
  const parts = [editionText(day, timeZone), dropsText(day.drops), podcastText(day), spendText(day)].filter(Boolean);
  if (day.run?.source === 'manual') parts.push('manual run');
  if (day.lateStart) {
    parts.push(
      `started ${clock(day.lateStart.takenAt, timeZone)} for its ${clock(day.lateStart.scheduledAt, timeZone)} slot`,
    );
  }
  return parts.join(' · ');
}

/**
 * A paused or missing daily schedule is a fault, never a choice: weekday news
 * always runs (Mon–Fri, free on local models), and a missed weekday cannot be
 * rebuilt, because an edition takes the articles of the 36 hours before it
 * runs. The on/off switch is the weekly podcast schedule's, not this one.
 * `schedule` is null when Temporal answered and has no daily schedule.
 */
export function scheduleProblem(schedule: ScheduleFacts | null | undefined): string {
  if (schedule === null) return 'There is no daily schedule, so no edition will run (pnpm schedule:upsert creates it).';
  if (!schedule?.paused) return '';
  const note = schedule.note ? ` ("${clip(schedule.note, 80)}")` : '';
  return (
    `The daily schedule is paused${note}, so no edition will run, and a missed day cannot be rebuilt. ` +
    'Resume it: temporal schedule toggle --schedule-id daily-edition --unpause.'
  );
}
function scheduleLine(schedule: ScheduleFacts, timeZone: string): string {
  const next = schedule.nextActionTimes[0];
  const when = next ? `next run ${editionDateForInstant(next, timeZone)} ${clock(next, timeZone)}` : 'no next run';
  const note = schedule.note ? ` (${clip(schedule.note, 80)})` : '';
  return (
    `Schedule: ${schedule.paused ? 'PAUSED' : 'active'}${note}, ${when}; ` +
    `${schedule.missedCatchupWindow} missed past the catch-up window, ${schedule.skippedOverlap} skipped for overlap`
  );
}

/** A day that only says why nothing ran, so a run of them can share one line. */
function quietReason(day: DayStatus): NoRunReason | undefined {
  const quiet =
    day.edition.kind === 'no-run' &&
    day.drops.length === 0 &&
    Object.values(day.podcasts).every((p) => p.kind === 'none') &&
    spendText(day) === '';
  return quiet && day.edition.kind === 'no-run' ? day.edition.why : undefined;
}

/** The month so far against the speech cap, e.g. `This month (2026-12, UTC): text $0.12, speech $0.29 of the $5 speech cap.` */
export function monthText(month: MonthSpend, speechCapUsd?: number): string {
  const unpriced = month.unpriced
    .map((u) => ` + ${u.tokens.toLocaleString('en-US')} ${u.model} tokens unpriced`)
    .join('');
  const cap = speechCapUsd === undefined ? '' : ` of the $${speechCapUsd} speech cap`;
  return `This month (${month.month}, UTC): text ${usd(month.textUsd)}${unpriced}, speech ${usd(month.speechUsd)}${cap}.`;
}

/** The `pnpm status` report: a header, one line per day (newest first) with detail lines, and a footer. */
export function formatStatus(report: StatusReport, spend?: { month: MonthSpend; speechCapUsd?: number }): string {
  const tz = report.timeZone;
  const lines = [`Cicada status, ${report.from} to ${report.to} (${tz})`];
  if (!report.temporalAsked) lines.push('Temporal: not asked; from the database alone.');
  else if (report.temporalError) {
    lines.push(`Temporal: ${clip(report.temporalError, 160)}. What only Temporal knows is missing below.`);
  }
  const schedule = report.schedule ?? (report.temporalAsked && !report.temporalError ? null : undefined);
  if (schedule) lines.push(scheduleLine(schedule, tz));
  else if (schedule === null) lines.push('Schedule: none.');
  const fault = scheduleProblem(schedule);
  if (fault) lines.push(`FAULT: ${fault}`);
  lines.push('');

  for (let i = 0; i < report.days.length; i++) {
    const day = report.days[i] as DayStatus;
    const why = quietReason(day);
    if (why) {
      // Join the following days (older ones) that say the same.
      let j = i;
      while (j + 1 < report.days.length && quietReason(report.days[j + 1] as DayStatus) === why) j++;
      const oldest = (report.days[j] as DayStatus).date;
      const label = j > i ? `${oldest} to ${day.date}` : day.date;
      lines.push(`${label}  ${noRunText(why)}${j > i ? ` (${j - i + 1} days)` : ''}`);
      i = j;
      continue;
    }
    lines.push(`${day.date}  ${dayText(day, tz)}`);
    for (const detail of detailLines(day)) lines.push(`            ${detail}`);
  }

  lines.push('');
  if (spend) lines.push(monthText(spend.month, spend.speechCapUsd));
  lines.push(
    'Spend is an estimate: text at the list prices in config/newsroom.json, speech as recorded against the monthly cap.',
  );
  return lines.join('\n');
}

/**
 * What is wrong with a morning, one sentence each; empty when nothing is. A
 * missing, failed or unpublished edition is wrong, and so is a published one
 * with fewer than `minStories` stories or a failed web export. A rejected
 * edition is a person's decision, and a run not yet due is not judged.
 */
/** What the morning check knows besides the day itself. */
export interface MorningContext {
  /** Set when Temporal did not answer. */
  temporalError?: string;
  /** The daily schedule: null when Temporal answered and has none, undefined when unknown. */
  schedule?: ScheduleFacts | null;
  /** The edition time zone, for clock times; America/Toronto when absent. */
  timeZone?: string;
}

export function morningProblems(
  day: DayStatus,
  minStories: number,
  { temporalError, schedule, timeZone = 'America/Toronto' }: MorningContext = {},
): string[] {
  const problems: string[] = [];
  const e = day.edition;
  switch (e.kind) {
    case 'published': {
      if (e.stories < minStories) {
        const drops = dropsText(day.drops);
        problems.push(
          `Only ${e.stories} ${e.stories === 1 ? 'story' : 'stories'} published, fewer than ${minStories}${drops ? ` (${drops})` : ''}.`,
        );
      }
      if (e.exportStatus === 'failed') problems.push('The web export failed, so readers cannot see the edition.');
      if (e.exportPending) problems.push('The web export has not finished, so readers may not see the edition yet.');
      break;
    }
    case 'rejected':
      break;
    case 'draft':
      problems.push('The edition was rendered but never published.');
      break;
    case 'running':
      problems.push(
        e.retry
          ? `The edition run is ${retryText(clippedRetry(e.retry, 140), timeZone)}.`
          : e.progress?.stage === 'waiting-for-wake'
            ? `The edition is waiting for the Mac to wake (${e.progress.wakeWait?.last === 'check-failed' ? 'the wake check did not complete' : 'the lid was closed'}): keep the lid open, or connect power and a display, and it runs within minutes.`
            : e.progress
              ? `The edition is still running (${e.progress.stage}, ${e.progress.storiesDone} of ${e.progress.storiesTotal} stories done).`
              : 'The edition run is stuck: no worker answered.',
      );
      break;
    case 'failed':
      problems.push(
        `The edition run failed${e.message ? `: ${clip(e.message, 140)}` : e.status ? ` (${e.status.toLowerCase()})` : ''}.`,
      );
      break;
    case 'no-run':
      if (noEditionProblem(e.why)) problems.push(noEditionProblem(e.why));
      break;
  }
  const fault = scheduleProblem(schedule);
  if (fault) problems.push(fault);
  if (temporalError) problems.push(`Temporal is not answering: ${clip(temporalError, 100)}.`);
  return problems;
}

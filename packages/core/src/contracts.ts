// Temporal contracts for the edition workflow (plan Sections 4.4 and 5, Step 5).
// The query/update *definitions* live here, in the shared contracts package, so the
// console (a Temporal client) imports them from '@newsroom/core' instead of reaching
// into worker internals. This module must stay free of Node APIs and I/O: workflow
// code imports it too, inside Temporal's deterministic sandbox.
import { defineQuery, defineUpdate } from '@temporalio/workflow';
import type { EditionStage } from './edition.ts';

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
}

/** Live state of one edition run, returned by `progressQuery` and at completion. */
export interface EditionProgress {
  editionDate: string;
  stage: EditionStage;
  missingSources: string[];
  storiesDone: number;
  storiesTotal: number;
  /** Set once an approve/reject update lands (or the timeout decides). */
  decision?: ApprovalDecision;
  /** The reason passed with a reject update, when one was given. */
  rejectionReason?: string;
}

export interface DailyEditionResult extends EditionProgress {
  stage: 'published' | 'rejected';
  storyCount: number;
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

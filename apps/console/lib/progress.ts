// The console's progress state for one edition date, plus the pure rules
// the panel renders by. This module is deliberately free of server-only
// imports (no Temporal client, no database) so the client panel can import
// the predicate as a value, not just the types.
import type { DailyEditionResult, EditionProgress } from '@newsroom/core';

/** Which start path produced a date's workflow run: a person (console/CLI) or the daily schedule. */
export type EditionRunSource = 'manual' | 'scheduled';

export type ProgressState =
  | { kind: 'running'; progress: EditionProgress; source: EditionRunSource }
  | { kind: 'finished'; result: DailyEditionResult; source: EditionRunSource }
  | { kind: 'not-running'; editionStatus?: string }
  | { kind: 'unreachable'; error: string };

/**
 * "Run now" is only ever offered for a date nothing has produced or is
 * producing: no workflow run of either origin (a run resolves to
 * 'running'/'finished') and no stored edition row. Anything else — a
 * running or finished scheduled run, a published/draft/rejected row —
 * makes starting a second run for the date a duplicate, so the panel does
 * not offer it and `startEdition` refuses it (PR #17 review fix).
 */
export function canRunNow(state: ProgressState): boolean {
  return state.kind === 'not-running' && state.editionStatus === undefined;
}

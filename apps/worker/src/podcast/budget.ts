// The monthly speech budget (design Section 5.4): every provider call is a row
// in `tts_calls`, and a paid call is refused before it is made when it would
// take the month past the cap. Configured list prices are counted even when a
// free-tier key is not actually charged.
import { type Db, schema } from '@newsroom/core/db';
import { like, sql } from 'drizzle-orm';
import type { Usage } from '../voice/port.ts';
import type { PodcastConfig } from './config.ts';

export class TtsBudgetError extends Error {
  override readonly name = 'TtsBudgetExceeded';
}

export function costUsd(config: PodcastConfig, model: string, usage: Usage): number {
  const price = config.prices[model];
  // An unknown model is not assumed to be free.
  if (!price) throw new TtsBudgetError(`No price is configured for speech model "${model}" (config/podcast.json)`);
  return (usage.amount * price.usdPerMillionOutput + (usage.inputAmount ?? 0) * price.usdPerMillionInput) / 1e6;
}

/** What this calendar month (UTC) has cost so far. */
export function monthSpendUsd(db: Db, now: Date): number {
  const row = db
    .select({ total: sql<number>`coalesce(sum(${schema.ttsCalls.costUsd}), 0)` })
    .from(schema.ttsCalls)
    .where(like(schema.ttsCalls.createdAt, `${now.toISOString().slice(0, 7)}%`))
    .get();
  return row?.total ?? 0;
}

/**
 * The longest audio accepted for a request, as a multiple of its expected
 * length. Anything longer is thrown away, but is billed first.
 */
export const MAX_AUDIO_LENGTH_RATIO = 2.5;
/** The shortest audio accepted, as a share of its expected length: anything shorter is truncated. */
export const MIN_AUDIO_LENGTH_RATIO = 0.45;

/**
 * Whether audio of this length is broken (truncated or looping) for text expected to take
 * `expectedSeconds`. One rule for a whole request and for each line of a voice that works line by line,
 * so lines that each pass can never add up to a segment that fails.
 */
export function audioOutOfBounds(actualSeconds: number, expectedSeconds: number): boolean {
  return (
    actualSeconds < expectedSeconds * MIN_AUDIO_LENGTH_RATIO ||
    actualSeconds > expectedSeconds * MAX_AUDIO_LENGTH_RATIO + 5
  );
}

/** The most a call can bill: output measured in audio can run long, text cannot. */
export function worstCaseUsage(expected: Usage): Usage {
  if (expected.unit !== 'audio-tokens' && expected.unit !== 'seconds') return expected;
  return { ...expected, amount: Math.ceil(expected.amount * MAX_AUDIO_LENGTH_RATIO) };
}

/** Throws when a call with this expected usage could pass the monthly cap. */
export function assertWithinBudget(db: Db, config: PodcastConfig, model: string, expected: Usage, now: Date): void {
  // Nothing to buy (every line already cached) spends nothing, whatever the cap or the price list.
  if (expected.amount <= 0 && (expected.inputAmount ?? 0) <= 0) return;
  const cost = costUsd(config, model, worstCaseUsage(expected));
  if (cost <= 0) return;
  const spent = monthSpendUsd(db, now);
  if (spent + cost > config.budget.monthlyCapUsd) {
    throw new TtsBudgetError(
      `Speech budget: $${spent.toFixed(2)} spent this month and up to $${cost.toFixed(2)} more would pass the $${config.budget.monthlyCapUsd} cap`,
    );
  }
}

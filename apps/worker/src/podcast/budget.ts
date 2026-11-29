// The monthly speech budget (design Section 5.4): every provider call is a row
// in `tts_calls`, and a paid call is refused before it is made when it would
// take the month past the cap. Free-tier models are priced 0.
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

/** Throws when making a call with this expected usage would pass the monthly cap. */
export function assertWithinBudget(db: Db, config: PodcastConfig, model: string, expected: Usage, now: Date): void {
  const cost = costUsd(config, model, expected);
  if (cost <= 0) return;
  const spent = monthSpendUsd(db, now);
  if (spent + cost > config.budget.monthlyCapUsd) {
    throw new TtsBudgetError(
      `Speech budget: $${spent.toFixed(2)} spent this month and about $${cost.toFixed(2)} more would pass the $${config.budget.monthlyCapUsd} cap`,
    );
  }
}

# Weekly podcast and model costs (draft, 2026-11-30)

## Goal

Keep the daily text edition and cut podcast spend: one English episode a week
built from the week's published editions, and Mandarin only on demand.

## What we spend today (2026-11-30)

| Step | Model | Usage | Cost (USD) |
|---|---|---|---|
| News summaries + checks, 19 stories | local Qwen | n/a | 0 |
| Podcast plan/script/check/rewrite, EN + ZH | gemini-3.8-flash | 127k in, 55k out | ~0.30 (estimate) |
| ZH speech, cut off by the spend cap | gemini-3.8-flash-tts | 4 chunks | ~0.08 (estimate) |

The estimates use list prices fetched from aistudio.google.com on 2026-11-30.
This pipeline accounts for well under $1 of the $4.42 on the bill (verified
from `llm_calls` and `tts_calls`). The rest came from elsewhere on the same
Google project: check AI Studio's usage by model and day.

`config/podcast.json` prices speech at $18 per 1M audio tokens, which is the
2027 rate. Until 2026-12-31 the rate is $9, so the budget guard is
conservative by 2x. That's fine to keep.

## Plan

Built on `feature/weekly-episode` (2026-12-01). What changed from the plan
below:

- **Material.** Not 3 deep and 5 brief by `importance`: importance is almost
  always 3 and older summaries have none, so a plain sort took all 12 picks
  from one day (verified on a copy of the live database). Stories are ranked
  inside their edition first, unscored counting as 3, and the 12 best go to
  the planner, which picks deep and brief stories as it does for a day.
- **IDs.** One episode per week is stored under the week's last day, with
  `fromDate` in its meta; the workflow ID is `episode-week-<last day>-<lang>`,
  not an ISO week number.
- **Mandarin.** On demand through `pnpm podcast:make <date> zh --week`, not
  the backfill: a make started by hand skips the `enabled` switch.
- **Text spend.** `pnpm status` already showed text spend per day; it now
  also ends with the month's text and speech against the $5 speech cap.

1. **Weekly English episode.** Add a `weeklyEpisodeWorkflow` that reads the
   last 7 published editions, picks about 3 deep and 5 brief stories (by
   `importance`, then by most sources), and reuses the existing plan, script,
   check, speech and export activities. `loadEpisodeMaterial` takes a date
   range instead of one date. The feed gets one item per week
   (`episode-week-YYYY-Www-en`).
2. **Schedule.** Stop passing `podcastLanguages` to the daily schedule. Add a
   second schedule, `weekly-episode`, for Saturday 08:00 America/Toronto,
   English only.
3. **Mandarin on demand.** Keep `zh.enabled: false`. Extend
   `pnpm podcast:backfill` (or add `pnpm podcast:make --week`) so
   `--language zh` makes the Mandarin episode for a chosen week or day.
4. **Budget.** The cap in `budget.monthlyCapUsd` guards speech only; text
   calls are recorded in `llm_calls` but not capped. Lower it from 15 to 5
   for speech, and add a text-spend line to the cost report. One weekly
   English episode should cost roughly $0.4–0.5 (estimate): speech is about
   $0.24 at the guard's price, and the text for 7 editions of material has
   not been measured yet.

Done when: a test week of 7 seeded editions yields one English script that
passes its checks, the daily schedule starts no episodes, and the backfill
command makes a Mandarin episode for a given week.

## Switching models

The seams already exist. Text models go through `apps/worker/src/models.ts`
(`provider:model` specs per role in `config/newsroom.json`). Speech goes
through the voice port (`apps/worker/src/voice/registry.ts`).

**Text to DeepSeek: done in #44 (merged 2026-11-30).**

- `models.ts` has a `deepseek:` provider (`@ai-sdk/deepseek`), used only when
  `DEEPSEEK_API_KEY` is in `secrets.env`.
- `thinkingOptions(provider, level)` maps the thinking setting per provider.
  DeepSeek has off, low and high, so minimal turns thinking off, low and
  medium become low, and high stays high.
- `config/newsroom.json` gives podcast scripts `script` and `scriptChecker`
  chains of `deepseek:deepseek-flash`, then `google:gemini-3.8-flash`, and
  `podcast.json` prefers `deepseek-flash` for checks.
- Structured output (verified, one trial): all 5 calls of a 2026-11-30
  English trial returned schema-valid objects from `deepseek-flash`. The AI
  SDK puts the JSON schema in the system message for DeepSeek. Whether that
  holds over many episodes is still uncertain.
- With thinking on, DeepSeek ignores `temperature`, so the script check's
  temperature 0 has no effect there (verified from the SDK's warning).
- Fallback is on errors only: a schema-valid DeepSeek answer is used even if
  it's a poor one, and Gemini isn't consulted. Writer and checker both prefer
  `deepseek-flash`, so their mistakes may be correlated.

**Speech elsewhere:** write an adapter, or hand an AI SDK speech model to
`lineByLineVoice`, and add one case in `registry.ts`.

### Prices (list, fetched 2026-11-30; DeepSeek off-peak / peak)

| | Input per 1M | Output per 1M | Speech |
|---|---|---|---|
| gemini-3.8-flash | $0.75 (→ $1.50 in 2027) | $3.75 (→ $7.50) | |
| gemini-3.5-flash-lite | $0.30 | $2.50 | |
| deepseek-flash | $0.15 / $0.30 (miss) | $0.60 / $1.20 | |
| deepseek-v4-pro | $0.66 / $1.32 (miss) | $1.98 / $3.96 | |
| gemini-3.8-flash-tts | | | $9 per 1M audio tokens (→ $18) |
| gemini-3.8-flash-lite-tts | | | $6 per 1M audio tokens (→ $12) |
| DeepSeek TTS | | | $0.45 per 10k characters ($0.225 on promotion) |

### Recommendation

- **Script text: deepseek-flash (now live).** On the same tokens it's about
  2.9x cheaper than gemini-3.8-flash at DeepSeek's peak price and about 5.8x
  off-peak, before cache discounts (estimate; Lily's arithmetic). The trial's
  60k in / 64k out cost about $0.09 at peak against about $0.29 on Gemini.
- **Speech: stay on Gemini, and try flash-lite-tts.** A 9-minute episode is
  about 13.5k audio tokens, roughly $0.12 on flash-tts or $0.08 on lite
  (estimate, assuming 25 tokens per second). The same episode on DeepSeek TTS
  (about 8k characters) costs about $0.36, so DeepSeek isn't cheaper for
  speech.
- **News: stay local.** It already costs nothing.

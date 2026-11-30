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
4. **Budget.** Lower `budget.monthlyCapUsd` from 15 to 5. One weekly English
   episode should cost roughly $0.4–0.5 (estimate), about $2 a month.

Done when: a test week of 7 seeded editions yields one English script that
passes its checks, the daily schedule starts no episodes, and the backfill
command makes a Mandarin episode for a given week.

## Switching models

The seams already exist. Text models go through `apps/worker/src/models.ts`
(`provider:model` specs per role in `config/newsroom.json`). Speech goes
through the voice port (`apps/worker/src/voice/registry.ts`).

**Text to DeepSeek** (for example, the podcast `script` role):

- `models.ts`: add a `deepseek:` branch using the AI SDK's DeepSeek provider
  (`@ai-sdk/deepseek`, not yet a dependency), keyed by `DEEPSEEK_API_KEY` in
  `secrets.env`. Skip it when the key is missing, like `google:`.
- Provider options are Google-only today: `thinkingConfig` in `models.ts`
  and `scriptThinking` in `podcast/script.ts`. Make them per-provider, so a
  DeepSeek call sends its own option or none.
- `podcast.json` `checkerModel` and the test that requires it to be a
  `google:` model in the checker chain both need generalizing.
- Structured output: DeepSeek documents JSON mode. Whether it holds our Zod
  schemas as reliably as Gemini is uncertain. Check with `pnpm eval:news`
  and a few scripts before switching.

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

- **Script text: try deepseek-flash.** For a script it's roughly 4–6x cheaper
  than gemini-3.8-flash (estimate). Keep Gemini as the fallback in the chain.
- **Speech: stay on Gemini, and try flash-lite-tts.** A 9-minute episode is
  about 13.5k audio tokens, roughly $0.12 on flash-tts or $0.08 on lite
  (estimate, assuming 25 tokens per second). The same episode on DeepSeek TTS
  (about 8k characters) costs about $0.36, so DeepSeek isn't cheaper for
  speech.
- **News: stay local.** It already costs nothing.

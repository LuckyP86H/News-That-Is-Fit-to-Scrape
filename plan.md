# Cicada: plan

Updated 2026-11-30. Earlier plans, decisions and the numbered Steps that code comments cite are in [`docs/plan-archive.md`](docs/plan-archive.md). How to run everything is in the [README](README.md).

## Done

| Built | What it does |
|---|---|
| Daily edition | Temporal on the Mac, Mon–Fri 06:30 America/Toronto: 8 sources, English and Chinese summaries (Gemini Flash-Lite first, local fallback), fact and vocabulary checks, publish |
| Private reading app | Cloudflare Worker and R2 behind Access: light, reading and dark themes; English, 中文, 对照; a row of days |
| Podcast pipeline | Two hosts per language, DeepSeek scripts with Gemini as fallback, Gemini/MiniMax voices, private feeds, `podcast:make` and `podcast:backfill`. `pnpm schedule:upsert` schedules the Saturday 08:00 English weekly show by default |
| Temporal practice | Workflows, schedules, retries, heartbeats, child workflows, safe code changes, replay tests |

**Now (2026-11-30):** the edition published 13 of 19 stories. The first real Mandarin episode (8 min 19 s) awaits a listen; the site could not play it until the byte-range fix in #47 deploys (`pnpm site:smoke` then passes every check). The English one failed on a word-of-the-day matching fault, since fixed; it was not remade, to save cost. Google's monthly spend cap interrupted speech for about two hours. Nothing is scheduled for podcasts yet. The checker date fix is not yet seen in a real edition. DeepSeek now writes scripts first; it has had one trial, not a real episode.

## Next

Work top to bottom. Each item ends when its "done when" is true.

### 1. Judge the first episodes

1. Listen to the Mandarin episode, and to the first English one once made, in a podcast app if possible. Note names read wrongly, claims that sound off, stiff turns, and whether you would play it again.
2. Optional machine check: `node apps/worker/scripts/podcast-listen.ts <episode.mp3> <episodes/date-lang.json>`. It finds obvious faults only; your ear decides.
3. Fix in `content/podcast/show-bible.<lang>.md` (bump `Version:`) and `lexicon.json` (pronunciation).
4. Mandarin stays off until you approve it (`languages.zh.enabled` in `config/podcast.json`).

**Done when:** each language has a yes or a short list of fixes.

### 2. Summary accuracy and story quality

The most important item. On the older code, 2026-11-28 published 6 of 20 stories and 11-29 published 5 of 18, and no story has ever combined two articles.

| Step | How | Tool |
|---|---|---|
| Measure | Every morning for a week: stories published, dropped, and why | `pnpm edition:report <date>` |
| Build a test set | Freeze 20 real stories with hand-marked correct and incorrect summaries, beside the synthetic cases | `evals/news/`, `pnpm eval:news` |
| Compare writers and checkers | Local against Gemini or DeepSeek on the same stories: factual errors, wrongly dropped stories, Chinese fluency, cost. Sends article text to that provider | `pnpm eval:news <date> <newsroom.db>`, with and without `NEWSROOM_LOCAL_ONLY=1` |
| Fix the losses | Change the model or the check prompt, whichever the comparison points to | `config/newsroom.json`, `apps/worker/src/activities/llm.ts` |
| Merge duplicates | Group by meaning instead of shared title words | Local embeddings in Ollama (for example `bge-m3`; untested here) |
| Choose better | Rank by significance and spread across sources, not number of sources then recency | `rankGroups` in `packages/core/src/news.ts` |

**Done when:** seven mornings in a row publish at least 15 stories, a spot check of 20 finds no invented facts, and you agree with the lead story most days.

### 3. A weekly English episode, Mandarin on demand

One English show a week from the week's editions, to keep speech cost low. Design and prices: [`docs/weekly-podcast-and-model-costs.md`](docs/weekly-podcast-and-model-costs.md). Built on `feature/weekly-episode`; what is left is running it.

| Step | How | Tool |
|---|---|---|
| Pick the week's stories | Built. The 7 days ending on the show's date, published editions only, at least 3 of them. The 12 best candidates, ranked inside each edition first (by `importance`, unscored counting as 3, then by most sources) so equal stories spread over the week; the planner picks deep and brief stories from them | `loadEpisodeMaterial(db, date, lang, fromDate)` |
| Make the episode | Built. `weeklyEpisodeWorkflow` runs the existing `episodeWorkflow` once per language as a child (`episode-week-<last day>-<lang>`); one failing language leaves the other. The prompts and show bibles know the weekly show ("the week to …", "Word of the week", "See you next Saturday") | Temporal, `apps/worker/src/workflows/episode.ts` |
| Schedule it | Built. `weekly-episode`, Saturday 08:00 America/Toronto, English by default (override with `NEWSROOM_PODCAST_LANGUAGES=en,zh` or `none`); the weekday news schedule starts no episodes. Re-running keeps a paused weekly schedule paused (the podcast off switch) | `pnpm schedule:upsert` |
| Mandarin on demand | Built. A make started by hand skips `languages.<lang>.enabled`, still needs published editions and stays within the speech budget. `podcast:backfill` still refuses a disabled language | `pnpm podcast:make <date> zh --week` |
| Cap the spend | Built. The speech cap is $5 a month (was 15). `pnpm status` ends with the month's text spend beside speech and the cap, counted as the cap counts (UTC month). A weekly English episode: about $0.4–0.5, speech about $0.24 of it (estimate). Keep the Google project's spend cap above the speech cap | `config/podcast.json`, `pnpm status`, AI Studio |
| Try cheaper speech | Compare `gemini-3.8-flash-lite-tts` by ear before switching | `config/podcast.json` |

Then subscribe in a podcast app with your private feed address.

Trial (2026-12-01, script only, Nov 25 to Dec 1, deepseek-flash, about $0.09): the weekly wording held, but the check failed twice on judgement calls (implied causes), the same class the second rewrite (#52) cleared for Nov 27/28. The trial tool allows one rewrite; the workflow allows two.

**Done when:** a test week of 7 seeded editions yields a script that passes its checks, and two Saturday episodes arrive without help, with their text and speech spend recorded.

### 4. Dependable mornings

- Alert when a morning has too few stories or a weekly episode is missing (a notification from the Mac is enough).
- Keep the Mac plugged in and awake at 06:30, or accept a late edition (12-hour catch-up).
- Fix the open `esbuild` security alert: an old copy comes in through `drizzle-kit`; override it in `pnpm-workspace.yaml` and run `pnpm check`.

**Done when:** you learn about a bad morning without opening the app.

### 5. Use it, share it, collect feedback

1. Use it daily for two or three weeks. Keep one note per day: what was useful, wrong, boring or missing.
2. Check it on your phone, tablet and desktop: all themes and languages, the home-screen app, lock-screen controls. At 320 px the header shows only the icon. Decide the page size: accept about 90 KB, or split the languages to get near 60 KB.
3. Invite a few people: add their email to the Cloudflare Access policy, and give each their own feed token in the `PODCAST_TOKENS` Worker secret (`npx wrangler secret put PODCAST_TOKENS`). These are your dashboard actions.
4. Ask each the same three questions: What did you read or hear to the end? What was wrong? What would make you come back?
5. Check source terms before inviting more than a small private group.

**Done when:** you can name the three changes readers want most.

### 6. Later, once feedback exists

| Idea | How |
|---|---|
| Feedback buttons | A Worker endpoint and Cloudflare D1 |
| Learning from feedback | A lessons file per language, edited by bullet, and a weekly Temporal review workflow you approve |
| More Chinese sources | Add to `packages/core/src/sources.ts`; only one of eight is Chinese |
| Short headline bulletin and an explainer per story | The two-format idea for audio; try on one day first |
| Offline reading | A service worker, after checking it works behind Access |

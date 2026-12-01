# Cicada: plan

Updated 2026-11-30. Earlier plans, decisions and the numbered Steps that code comments cite are in [`docs/plan-archive.md`](docs/plan-archive.md). How to run everything is in the [README](README.md).

## Done

| Built | What it does |
|---|---|
| Daily edition | Temporal on the Mac, 06:30 America/Toronto: 8 sources, English and Chinese summaries (Gemini Flash-Lite first, local fallback), fact and vocabulary checks, publish |
| Private reading app | Cloudflare Worker and R2 behind Access: light, reading and dark themes; English, 中文, 对照; a row of days |
| Podcast pipeline | Two hosts per language, DeepSeek scripts with Gemini as fallback, Gemini voices, private feeds, `podcast:make` and `podcast:backfill`. English enabled, Mandarin disabled; neither scheduled yet |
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

One English show a week from the week's editions, to keep speech cost low. Design and prices: [`docs/weekly-podcast-and-model-costs.md`](docs/weekly-podcast-and-model-costs.md). The weekly parts are not built yet.

| Step | How | Tool |
|---|---|---|
| Pick the week's stories | The last 7 published editions: about 3 deep and 5 brief, by `importance`, then by most sources | `loadEpisodeMaterial` takes a date range |
| Make the episode | `weeklyEpisodeWorkflow` reusing the plan, script, check, speech and export activities; one feed item per week (`episode-week-YYYY-Www-en`) | Temporal, `apps/worker/src/workflows/` |
| Schedule it | `weekly-episode`, Saturday 08:00 America/Toronto, English only; the daily schedule starts no episodes | `pnpm schedule:upsert` |
| Mandarin on demand | A command for a chosen week or day; separate manual/backfill permission from scheduled enablement so `zh.enabled=false` blocks schedules, not an explicit on-demand make, still requiring published material and budget checks | `pnpm podcast:make --week` or `podcast:backfill` |
| Cap the spend | The cap guards speech only: lower `budget.monthlyCapUsd` from 15 to 5, and add text spend (recorded in `llm_calls`) to the cost report. About $0.4–0.5 an episode, speech about $0.24 of it; text for a week of material is unmeasured (estimates). Keep the Google project's spend cap above the speech cap | `config/podcast.json`, AI Studio |
| Try cheaper speech | Compare `gemini-3.8-flash-lite-tts` by ear before switching | `config/podcast.json` |

Then subscribe in a podcast app with your private feed address.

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

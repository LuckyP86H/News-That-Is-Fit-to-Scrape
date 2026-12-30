# News That Is Fit to Scrape

The foundation of an AI-first news site in English and Mandarin, built to learn [Temporal](https://temporal.io) hands-on.

> Originally a 2019 bootcamp assignment (Express, MongoDB, Cheerio, Handlebars). That code is preserved at the git tag `legacy-2019`.

## Phase One at a glance

![Phase One architecture overview: seven feeds flow into the tested Temporal activities and SQLite; the edition workflow, schedule, approval step, web UI and audio are not built yet](docs/architecture-overview.svg)

*What Phase One built (green) and what it deliberately did not (dashed grey). The Cloudflare Worker is a placeholder — it is not the Temporal worker.*

![Animated tour: the architecture, the twelve plan steps with their statuses, and where PR #14 stands](docs/phase-one-tour.gif)

*A short tour of the same ground: the architecture, the status of all twelve steps, and the PR #14 check state. Per-step diagrams live in [docs/plan/](docs/plan/).*

![Reader view: a sample daily edition — one story in English and Chinese, as a reader sees it](docs/reader-view.gif)

*Reader view — sample edition assembled from the repo's real feed fixtures + mock-model summaries; the console (Step 5) now renders real editions at `/editions/[date]`.*

## Status: Phase One + Steps 4–6, Step 7 prepped, Step 8, Step 9 prepped, Step 10 (three of six stretch goals built), Step 12 (published editions on Cloudflare, behind Access)

**Where it's heading:** every weekday morning (Mon–Fri), collect AI news from RSS feeds, merge duplicate articles into stories, have an LLM write a short English and Chinese summary of each story, wait for approval, and publish the edition. Each step will run inside a durable Temporal workflow, so a crashed worker picks up where it stopped.

**What works today:**

- A TypeScript 7 workspace on Node 24, with type checks, lint, tests and CI.
- The building blocks of the newsroom, as tested Temporal activities:
  - fetch and parse 7 RSS/Atom feeds (6 English, 1 Chinese), plus Hacker News through its API (Step 10);
  - store articles in SQLite, once per article;
  - group articles about the same event into stories;
  - write a bilingual summary of a story with a local LLM, sending heartbeats while it generates;
  - render an edition as Markdown, JSON and RSS, and publish it at most once per date.
- A Temporal worker that hosts those activities, plus a placeholder `ping` workflow that proves the worker, bundler and client are wired up.
- **Step 4: the `dailyEditionWorkflow`** — fetches all feeds in parallel (a broken feed is recorded as missing, not fatal), clusters stories, summarizes them on a separate one-at-a-time `llm` task queue, renders and publishes the edition exactly once per date. A story whose summary keeps failing is skipped; the edition still publishes.
- **Step 4: a key-vocabulary list per story** (the v1 learning feature): 3–5 English terms per story, each with a short English definition and a Chinese gloss, produced by the same `summarizeStory` call and printed in the Markdown and JSON editions.
- **Step 4: a scripted kill test** (`pnpm kill-test`): starts an edition, SIGKILLs the worker mid-summary, waits past the heartbeat timeout, restarts it, and asserts no finished work was redone and the edition was published exactly once. A replay test replays the first real edition's recorded history in CI.
- **Step 5: approval through a web console** (`apps/console`, Next.js): the workflow reports progress through a query and waits between rendering and publishing for an approve/reject update, whose validators refuse any decision that doesn't arrive in the `awaiting-approval` stage. If nobody decides within the approval timeout (2 hours by default), the edition auto-publishes. The console shows today's stage and story progress live, and its Approve/Reject buttons send those updates; a rejected edition is not published.
- **Step 6: a weekday schedule** (Temporal Schedules): a schedule starts the edition workflow Monday through Friday at 06:30 America/Toronto, with overlap SKIP and a 12-hour catch-up window, so an edition still runs when the Mac wakes late. The workflow dates itself from the schedule's scheduled start time (`TemporalScheduledStartTime`), never from when it happens to run, so a late wake still gets the right date. It picks the articles of the 36 hours before it actually runs, though, so a missed news day cannot be rebuilt later (see "Missed a morning?" below). The schedules are created by an idempotent script (`pnpm schedule:upsert`), the local dev server persists to a database file, and LaunchAgent templates under `ops/launchd/` keep the server and worker running at login.
- **Step 7: prepped, not started.** The codebase was already profile-driven, so the prep is tests and a runbook, both merged: profile-resolution tests pin the `local`/`cloud` connection shapes, and `docs/step-7-cloud-signup.md` rehearses signup day. No Temporal Cloud account exists and the 90-day clock has not started — signing up puts a card on file, so it waits on the owner's explicit approval.
- **Step 8: changing code safely on a live system.** The edition's Markdown layout changed behind `patched('render-v2')` (later deprecated) while editions were in flight — an edition waiting for approval kept the old layout, the next one got the new contents block — and replay tests pin the histories from before and after the change. Per-story work moved into a `storyWorkflow` child workflow that adds a fact self-check: each summary is checked against its excerpts, re-written once with the checker's feedback if it fails, and skipped if it fails again; the edition still publishes.
- **Step 10: Hacker News as an eighth source**, through its public API, with a cheap local-LLM check ("is this about AI?", on the `llm` queue) filtering its stories before clustering — anything that isn't a clear yes never forms a story. A **news-desk workflow** keeps a watchlist by Signal, scans published editions for watched topics, records matches in its queryable state, and continues as new to keep its history small. A **deep-dive agent**: a button on each story in the console starts a `deepDiveWorkflow` built on Temporal's AI SDK plugin — the model calls tools (fetch the article page, find related stories) as activities, progress streams back through a query, and the briefing lands in `.data/deep-dives/`. The other three stretch goals were not built: the public edition and the audio edition moved into Phase Four (Steps 12 and 14), and Langfuse traces are parked until an external account exists.
- **Step 12: every published edition is also a website.** Right after `publishEdition`, the workflow runs a second, independent publish step behind `patched('export-edition')`: the `exportEdition` activity renders the edition page (HTML), a JSON view and the archive index from the stored summaries — pure templates in `packages/core`, every field escaped, links only for http/https URLs — and uploads them to Cloudflare R2, the edition's objects first and the index last. A small Worker (`apps/site`) serves the bucket: everything sits behind Cloudflare Access (email PIN login), and the Worker verifies the Access JWT itself and fails closed — no valid token, no page — while `/pub/<token>/feeds|audio` serves podcast clients that can't do a PIN login and `/pub/static/` stays open. A failed export never unpublishes anything: the workflow result records `exportStatus: 'failed'`, and the manual command below re-runs the same activity for backfills and retries. *Status: built (PR #30 merged); the archive fills once the backfill below runs. Access currently uses a placeholder policy (Cloudflare account members only, 7-day session); the email PIN login and the `/pub/*` bypass that opens the podcast and static routes come after the first deploy (`docs/plan-archive.md` Step 12, "Still open").*

The podcast and the reading app described below are built. **Not started:** the move to Temporal Cloud (Step 7, prepped above). What is next is in [`plan.md`](plan.md).

**Known limits:** the writer/checker can still state things the source doesn't say (the self-check catches some of it), and story grouping only compares headlines. Both are tracked in `plan.md` Next item 2.

## See it work (Steps 4–8)

![Safe deploy on the local dev server: the final-code edition completed, one story child's own separate history (summarize and self-check only), the v2 contents block in its published Markdown, and the replay suite passing over the histories from before and after the patch](docs/safe-deploy.gif)

*Changing code safely on a live system (Step 8) — recorded with VHS from the real local runs: `edition-2026-11-20` COMPLETED on the final code, story-3's own 17-event history (its summarize + self-check activities and nothing of the parent's), the `## Contents · 目录` block the render-v2 layout added, and the replay suite passing over all five committed histories — including the Step 4 history recorded before any patch existed. Re-record with `pnpm gifs` (see `scripts/gifs/record.sh`).*

![The daily schedule and a backfill: the schedule's description (06:30 America/Toronto, next runs listed), a backfill over a past morning, and the published edition carrying that past date](docs/morning-schedule.gif)

*The daily schedule plus a backfill (Step 6) — recorded with VHS from the real system: the `daily-edition` schedule (06:30 America/Toronto), a backfill over the 2026-11-19 slot, and `.data/published/2026-11-19.md`, produced on 2026-11-24. It carries the past date but the news of the day it ran, which is why a news backfill is no longer advised. Re-record with `pnpm gifs` (see `scripts/gifs/record.sh`).*

![Approve an edition in the console: the progress bar moves while summaries are written, the edition reaches awaiting-approval, Approve is clicked, and the published edition opens](docs/approve-edition.gif)

*Approving a real edition in the console (Step 5) — recorded with Playwright from the running console, worker and local model: progress moves story by story, the workflow waits at `awaiting-approval`, and one click publishes the edition. Re-record with `pnpm gifs` (see `scripts/gifs/record.sh`).*

![Crash and resume: a real pnpm kill-test run — the worker is SIGKILLed after 3 summaries, waits past the heartbeat timeout, restarts, and the edition finishes 20/20 with no finished story redone and exactly one publish](docs/crash-and-resume.gif)

*Crash and resume — a real `pnpm kill-test` run recorded with VHS (played back at 12×): worker A is SIGKILLed mid-edition, worker B picks the edition up after the heartbeat timeout, and every assertion passes. Re-record with `pnpm gifs`.*

![The real 2026-11-22 edition in the Temporal Web UI: COMPLETED, 191 event-history entries over 10m 21s — the last events, then the first events, then an expanded fetchFeed result](docs/edition-history.gif)

*The same first real edition (2026-11-22) in the Temporal Web UI: 191 history events, 10m 21s end to end, result `published`. Its history is also committed as a replay fixture (`apps/worker/test/histories/`).*

## Stack

TypeScript 7 · Node.js 24 (runs `.ts` directly) · pnpm 12 workspaces · Temporal TypeScript SDK 1.26 · Vercel AI SDK 7 · Ollama (`qwen3.5:9b`) · SQLite + Drizzle · Biome · Vitest

Everything runs locally at no cost: local LLM, local Temporal dev server, SQLite file.

| Package | Purpose |
| --- | --- |
| `packages/core` | Shared types and contracts (including the workflow's query/update definitions), the source list, pure helpers (URL canonicalizing, story grouping, edition rendering), and the database schema (`@newsroom/core/db`) |
| `apps/worker` | Temporal activities, workflows and the worker process |
| `apps/console` | Next.js console: today's edition progress, approve/reject, and past editions read from SQLite |
| `apps/site` | Cloudflare Worker: serves the exported editions from R2 behind Access (Step 12) |

## Try the reading app and the podcast (overhaul, 2026-11-29)

![The daily edition: text, then audio, then reading and listening](docs/overhaul-pipeline.svg)

![The reading page on a phone and a desktop, with synthetic content](docs/reading-page.gif)

Preview a published edition on your machine; nothing is uploaded:

```sh
export NEWSROOM_EXPORT_DIR=/tmp/news-preview
pnpm export:edition 2026-11-29       # any published date
pnpm preview:site /tmp/news-preview 8788
# open http://localhost:8788/editions/2026-11-29/
```

Make that date's two-host episodes (needs `GOOGLE_GENERATIVE_AI_API_KEY` in the secrets file, ffmpeg, and a running worker; keep `NEWSROOM_EXPORT_DIR` set on the **worker** to stay off Cloudflare):

```sh
pnpm podcast:make 2026-11-29 en          # one edition's episode; about 2 minutes; 7 speech requests
pnpm podcast:make 2026-11-28 en --week   # the weekly show for Nov 22 to 28 (needs 3 published editions)
node apps/worker/scripts/podcast-listen.ts <episode.mp3> <episodes/date-lang.json>   # a model's review
```

A language switched off (`languages.<lang>.enabled: false` in `config/podcast.json`) is skipped by schedules and the backfill. A make you start by hand is on demand and works anyway (`pnpm podcast:make 2026-11-28 zh --week`); it still needs published editions and stays within the speech budget. `apps/worker/scripts/podcast-script.ts <date> <lang> [--week]` writes a script as text without speech; it refuses hosted (paid) models unless you add `--paid`.

### Make missing episodes (backfill), step by step

Run these from the main checkout on `master`, with the worker running. Only step 4 costs money.

1. **Check the worker and the date's edition.** An episode needs a published edition.
   ```sh
   sh ops/launchd/install.sh --check
   pnpm status --from 2026-11-27 --to 2026-11-29
   ```
2. **Check the speech provider.** `languages.<lang>.voice` in `config/podcast.json` names it: `gemini-dialogue` needs `GOOGLE_GENERATIVE_AI_API_KEY`, `minimax` needs `MINIMAX_API_KEY` (both in `~/Library/Application Support/newsroom/secrets.env`). After editing either file, restart the worker so it reads them:
   ```sh
   launchctl kickstart -k gui/$(id -u)/com.newsroom.worker
   ```
3. **Dry run (free).** Lists the missing episodes and the estimated speech cost; nothing is made.
   ```sh
   pnpm podcast:backfill --language en --from 2026-11-27 --to 2026-11-29
   ```
4. **Make them (paid).** Same command plus `--make`. Add `--limit 1` to try one first. It stops at the first failure.
   ```sh
   pnpm podcast:backfill --language en --from 2026-11-27 --to 2026-11-29 --make
   ```
5. **Check the result.** Each date should show the language as ready; a failure shows its reason.
   ```sh
   pnpm status --from 2026-11-27 --to 2026-11-29
   ```

Safe to repeat: an episode that is already made is not made again, and a failed one is retried. An episode made late is dated by its edition in the feed. Mandarin is refused while `languages.zh.enabled` is `false`. News itself cannot be backfilled (see "Missed a morning?" below).

Model and cost settings, in the secrets file:

- By default every role uses its cross-family hosted chain in `config/newsroom.json` (Tier 1), falling back to the local model when a provider key is missing or the hosted calls fail. `NEWSROOM_HOSTED_ROLES` selects the tier per role: `checker` keeps the writer local and only the judge hosted (Tier 2; add `script,scriptChecker` for hosted podcast scripts), `none` keeps every language-model call on the Mac (Tier 3), and a comma-separated list such as `writer,checker,vocabulary,script,scriptChecker` enables exactly those roles. It overrides `NEWSROOM_LOCAL_ONLY`; on its own, `NEWSROOM_LOCAL_ONLY=1` is Tier 3, and adding `NEWSROOM_HOSTED_PODCAST=1` lets only podcast scripts be written and checked by the hosted models. Speech always goes to its provider.
- `config/podcast.json` holds list prices (Google's, as announced from 2027-01-01, which are higher than today's), so the monthly speech cap (`budget.monthlyCapUsd`, $5) counts them even on a free-tier key, which is not actually charged. Text is uncapped unless `budget.monthlyTextCapUsd` is set in `config/newsroom.json`: once a calendar month's (UTC) text spend at the configured prices reaches it, every role runs on its local models until the month ends. `pnpm status` ends with the month's text spend beside speech and the cap.

Schedule the weekly show (Saturday 08:00 America/Toronto, recapping the week's weekday editions — English by default; override with `NEWSROOM_PODCAST_LANGUAGES=en,zh` or `none`):

```sh
pnpm schedule:upsert
```

Pausing the `weekly-episode` schedule turns podcasts off; re-running the command keeps it paused.

Change what the hosts do in `content/podcast/show-bible.<lang>.md` (bump `Version:`), how names are spoken in `content/podcast/lexicon.json`, voices and length in `config/podcast.json`, and the reader profile in `content/editorial/audience.md`. `pnpm eval:news` checks the news writer and checker after a prompt or model change.

## Run it

Prerequisites: Node 24 (`nvm use`), pnpm 12, the [Temporal CLI](https://docs.temporal.io/cli), and [Ollama](https://ollama.com).

```sh
nvm use
pnpm install
pnpm check                     # typecheck + lint + tests (no LLM needed; the first run needs network once, to download the Temporal test server)
```

Run the worker against a local Temporal server:

```sh
temporal server start-dev      # another terminal; Web UI at http://localhost:8233
temporal config set --profile local --prop address --value localhost:7233
pnpm --filter @newsroom/worker start
temporal workflow execute --type ping --task-queue newsroom --input '"hello"'
```

Run a whole edition (Step 4):

```sh
pnpm --filter @newsroom/worker start   # one terminal: the newsroom + llm workers
pnpm --filter @newsroom/worker start-edition            # another terminal: today's edition
pnpm --filter @newsroom/worker start-edition 2026-11-22 # or a specific date
# The workflow ID is edition-<date>, so a second concurrent run for the same date is refused.
# The published edition lands in .data/published/<date>.md
pnpm kill-test                 # the crash-and-resume proof (needs the dev server, no LLM)
pnpm resilience-test           # lid closed at the slot, then a model outage: wait, roll back, retry (dev server, no LLM)
```

Approve an edition from the console (Step 5):

```sh
pnpm --filter @newsroom/worker start   # one terminal: the newsroom + llm workers
pnpm --filter @newsroom/console dev    # another terminal: http://localhost:3000
# On the page: "Run now" starts today's edition with approval required.
# Watch the story progress, then Approve (publishes) or Reject (doesn't).
# Editions that nobody decides on within the approval timeout auto-publish.
pnpm --filter @newsroom/worker start-edition -- --require-approval   # CLI equivalent
```

Run it every weekday morning (Step 6):

```sh
# 1. A persistent dev server (replaces any in-memory one on ports 7233/8233).
#    The database file is what makes schedules and history survive restarts —
#    do NOT use `brew services start temporal`, which runs in memory.
temporal server start-dev --db-filename .data/temporal.db

# 2. The worker (another terminal):
pnpm --filter @newsroom/worker start

# 3. Create the schedules (idempotent — re-running updates them):
pnpm schedule:upsert
#    daily-edition: Mon–Fri 06:30 America/Toronto, overlap SKIP, 12-hour
#    catch-up window, approval 'auto' — unattended weekday runs publish on
#    their own, dated from the scheduled start time. News always runs on
#    weekdays: never pause this schedule (pnpm status and the morning check
#    report a pause as a fault).
#    weekly-episode: Saturday 08:00 America/Toronto, defaulting to English
#    (override with NEWSROOM_PODCAST_LANGUAGES=en,zh or none). Pausing this
#    schedule is the podcast off switch.
#    Re-run it after every pull that changes src/schedule.ts: restarting the
#    worker never updates a schedule on the server. The worker at startup,
#    pnpm status and the morning check warn while the live schedules differ
#    from the code.
```

**Keep the Mac able to run the 06:30 edition.** With the lid closed on battery nothing can keep a Mac awake: the edition waits at its wake gate (shown as "waiting for the Mac to wake" in `pnpm status`, the console and the morning check) and runs within minutes of the lid opening, or gives up at 18:30. To have it run on time:

```sh
# Wake (or power on) the Mac just before each run; Saturday covers the weekly show.
sudo pmset repeat wakeorpoweron MTWRFS 06:28:00
pmset -g sched                      # check it; undo with: sudo pmset repeat cancel
# On power with an external display, a closed lid does not sleep the Mac
# (AppleClamshellCausesSleep = No), which the wake gate accepts.
pmset -g assertions                 # while a run works, PreventUserIdleSystemSleep is held
pmset -g log | grep -E 'DarkWake|Wake from'   # what the Mac did overnight
```

**Missed a morning?**

- A missed news day cannot be rebuilt. An edition takes the articles first seen in the 36 hours before it runs, so a run started later for a past date would publish today's news under that date. Do not backfill `daily-edition`.
- The schedule's 12-hour catch-up window covers only a late wake: a Mac that wakes before 18:30 still runs that morning's edition.
- Episodes can still be made later for any published edition: `pnpm podcast:backfill` (see "Try the reading app and the podcast" above).

```sh
# One-command report of a morning's edition — outcome, story counts, and
# which stories were dropped and why (defaults to today):
pnpm --filter @newsroom/worker edition:report              # today
pnpm --filter @newsroom/worker edition:report 2026-11-27   # a specific date
# The report itself is the result: exit 0 whenever a report prints (even for a failed or terminated run); exit 1 only when no report could be produced (bad date, extra arguments, server unreachable).
# Temporal keeps a finished run for 24 hours (the dev server's namespace
# retention), so for older days use pnpm status below.

# What each recent day made, missed or failed: the edition (or why there is
# none), each podcast language, dropped stories by reason, text and speech
# spend. Read-only; built from the database, with Temporal adding runs in
# progress, failure messages and the schedule.
pnpm status                                  # the last 14 days
pnpm status --days 30
pnpm status --from 2026-11-20 --to 2026-11-27

# The morning check: one macOS notification when today's edition is missing,
# failed, unpublished, under 10 stories or not on the web, or when the daily
# schedule is paused or gone; silent on a good morning. It waits for a run
# still going. The LaunchAgent below runs it Mon–Fri at 08:00.
pnpm morning:check --dry-run                 # print instead of notifying
pnpm morning:check --date 2026-11-30 --min-stories 15
```

Publish an edition to the web (Step 12):

```sh
# Automatic: an edition the workflow publishes is exported to R2 right
# after publishing — watch for exportStatus in the report above.
# By hand — the same activity code, no Temporal server needed — for
# backfills (every already-published date) and failed exports:
pnpm export:edition 2026-11-27
# Credentials come from ~/Library/Application Support/newsroom/secrets.env
# (mode 600, outside the repo): R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and
# R2_ENDPOINT. Without them the export refuses, non-retryably; the edition
# stays local and its result records exportStatus: 'failed'.
# A story the fact check dropped from an edition can be run again and,
# if its new summary passes, added to that edition — published or not.
# Needs the worker and Temporal running; costs one story's model calls.
# A summary that fails again changes nothing (the cause is printed).
# Re-running it for a story that already has a summary just refreshes the
# edition's files and export, so a backfill that died mid-refresh is
# finished by running the same command again:
pnpm story:backfill 520
# Read the result at https://news-that-is-fit-to-scrape.paulxu155.workers.dev
# (Cloudflare Access login; the email PIN policy replaces the current
# account-members placeholder after the first deploy — docs/plan-archive.md, Step 12).
# After each deploy or Access policy change, check what a stranger sees
# (no credentials; exits 1 if any gated path answers, or if an open file
# comes back with wrong byte ranges, which stops audio playing):
pnpm site:smoke https://news-that-is-fit-to-scrape.paulxu155.workers.dev
```

Keep it running at login (macOS LaunchAgents, templates in `ops/launchd/`). One idempotent script fills in the templates' paths, starts the agents, waits until the server is healthy and the worker polls, creates or updates the schedules (`daily-edition` and `weekly-episode`), and prints the state:

```sh
git switch master && git pull --ff-only   # the agents run this checkout's code
sh ops/launchd/install.sh                 # install or reinstall; safe to re-run
sh ops/launchd/install.sh --check         # report only: agents, server, worker pollers, schedule
sh ops/launchd/install.sh --uninstall     # stop the agents and remove them
```

The server and worker agents use `KeepAlive` and log to `.data/logs/` (the worker's SDK log is `worker.error.log`); the third agent re-applies `OLLAMA_NO_CLOUD=1` at every login; the fourth runs the morning check Monday–Friday at 08:00 (once on wake if the Mac slept through it) and logs to `.data/logs/morning-check.log`. macOS shows its notifications as coming from Script Editor: if none appears, allow Script Editor in System Settings → Notifications. The script finds the Temporal CLI with `command -v temporal` and the newest nvm Node 24; `TEMPORAL=`, `NODE24=` and `NEWSROOM_REPO=` override them. Keep this checkout on `master`: switching branches changes what the worker runs the next time it restarts.

![Installing the LaunchAgents: the script's paths, the three agents started, the server healthy and the worker polling, the daily schedule updated, then a later --check run and the three plists in ~/Library/LaunchAgents](docs/launchagents-install.gif)

*The LaunchAgent install (Step 6) — recorded with VHS from the real install on the owner's Mac, 2026-11-27.*

Check the activities against the real world (live feeds and the local model, about 20 seconds):

```sh
ollama create newsroom-qwen -f ops/ollama/Modelfile     # once
NEWSROOM_LIVE=1 pnpm exec vitest run apps/worker/test/live.test.ts --silent=false
```

It prints a two-story bilingual edition. The test writes to a temporary folder, not to your data.

## Good to know

- **Local data** lives in `.data/` (gitignored): the SQLite database, the Temporal dev server's database file (`temporal.db`, Step 6), logs, and generated editions.
- **Database changes:** edit `packages/core/src/db/schema.ts`, then run `pnpm --filter @newsroom/core db:generate` to create a migration. Migrations apply automatically when the database is opened.
- **Workflow code is restricted.** Files under `apps/worker/src/workflows/` can't import Node APIs, the database or LLM libraries; Biome enforces this. Temporal replays workflow code, so side effects belong in activities.
- **Test feeds** in `apps/worker/test/fixtures/` are real feeds trimmed to three items each.

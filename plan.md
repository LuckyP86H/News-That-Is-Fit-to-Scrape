# News-That-Is-Fit-to-Scrape: plan and handoff

**Updated:** 2026-11-24.
**Where it's heading:** an AI-first news site that works well in English and Mandarin, grown out of this repo's 2019 news app.
**How it gets there:** by learning Temporal hands-on, one verified step at a time.
**Where it stands:** Phase One, the TypeScript foundation (Steps 0–3), is built, committed and its GitHub Actions checks pass. Pull request #14 was approved in review round 3 and merged into `master` on 2026-11-22 at the owner's call, closing Phase One. Step 4 — the daily edition workflow and the v1 vocabulary feature — was merged into `master` on 2026-11-24 (pull request #15, merge commit `5fe3a8f`). Step 5 — progress, approval and the console — is built on branch `step-5-console-approval` and is in review as pull request #16. Step 6 — the daily schedule, unattended and local — is built on branch `step-6-daily-schedule`, stacked on Step 5, and is in review as pull request #17. One deployment check is failing — the Cloudflare Workers Builds check, for reasons recorded in Section 0.2; it is not a code failure. Section 0 has the exact state and the next actions. The state was independently re-verified in the takeover review of 2026-11-22 (Section 0.2, last rows).
**Cost rule:** $0 by default. On 2026-11-22 the owner relaxed the old zero-cost constraint: paid experiments are allowed, but only after the owner approves each one. Nothing paid has been started (Sections 6 and 7).

A fact is stated plainly only where it was checked, and each results table says how. Assumptions and unverified items are marked **(verify in Step N)** or listed in Section 6.

**Contents:** 0. Status and handoff · 1. The project in one page · 2. Decisions · 3. Starting point · 4. Architecture · 5. Steps · 6. Cost rules and open questions · 7. Direction after Phase One · 8. Future goals · Appendices

---

## 0. Status and handoff: read this first

**Visual summary:** the [Phase One architecture overview](docs/architecture-overview.svg) shows what is built and what is not on one page; it is embedded, together with an animated tour (`docs/phase-one-tour.gif`), in the README's "Phase One at a glance" section.

### 0.1 Is Phase One a good place to pause?

**Yes, as a foundation.** Steps 0–3 are a complete, reviewable unit, and Step 4 is a clean place to start again.

What Phase One demonstrates:

- **A sound modern TypeScript build:** TypeScript 7, Node 24, a pnpm workspace, lint, tests and CI.
- **Every building block of the newsroom,** tested, and run against live feeds and the local model: fetch, store, group, summarize in two languages, render, publish.
- **Temporal fits this toolchain.** Step 1 proved the SDK works with it, and the worker hosts all the activities.

What it does not demonstrate, and the pull request must say so:

- **Temporal doesn't orchestrate anything real yet.** The only workflow is a placeholder called `ping`. The workflow that runs an edition is Step 4.
- **There is no product to use yet:** no schedule, approval step, web page or audio.
- **Summary quality isn't ready for readers** (Section 0.4).

Why pause here and not after Step 4:

- Step 4 is where the Temporal learning starts in earnest, so it deserves its own branch and pull request.
- This pull request is already large, mostly deletions.
- Merging it removes the broken 2019 app from `master`. GitHub reported 119 open Dependabot alerts on the repo on 2026-11-22; they should clear once the old lockfile is gone **(verify after merging)**.

**Takeover review, 2026-11-22: the verdict stands**, with two qualifications that the rest of Section 0 now records:

- The pull request shows one failing check, from Cloudflare Workers Builds. That check is failing because the hand-created dashboard Worker has no deployable code in this repo yet (Section 0.2) — it is a deployment placeholder, not a Phase One code failure, and it does not block the merge. It must be understood before merging, so the red check isn't mistaken for broken code.
- This review verified the state read-only — repository tree, commits, pull request and check runs through the GitHub API, plus static inspection of the code — and did **not** re-run `pnpm check` in the review environment. The pass evidence for the final commit is the GitHub Actions runs on that exact commit, together with the Mac runs recorded in Section 0.2.

### 0.2 Exact state

| Item | State | How it was checked (2026-11-22) |
|---|---|---|
| Steps 0–2 | Done, committed as `28c72ba`, pushed | CI run 44996640844 passed on that commit |
| Step 3 code | Done, committed as `4ec2ce1`, pushed | `git log` on branch `rebuild/typescript` |
| Checks on the whole tree | Pass locally | On the owner's Mac (Phase One build session): `pnpm check` exits 0: type check, Biome, and 35 tests with 1 skipped (the opt-in live test). After the review round 1 fixes: 37 tests, 1 skipped |
| Live check: real feeds and the local model | Pass, 4 runs in a row | The run read in full showed 7 of 7 feeds fetched, 20 stories formed, and 2 summaries written in about 5.5 s each |
| Worker | Starts with every activity; `ping` returns `pong` | The README quick-start |
| Clean install, as CI does it | Exits 0 locally | `pnpm install --frozen-lockfile` |
| CI on the Step 3 code | Passed | CI run 44999189380 on `4ec2ce1`: install, type check, lint and tests on GitHub's Linux runner |
| Pull request | **Merged:** [LuckyP86H/News-That-Is-Fit-to-Scrape#14](https://github.com/LuckyP86H/News-That-Is-Fit-to-Scrape/pull/14), `rebuild/typescript` into `master` | Opened 2026-11-22; approved in review round 3 and merged the same day at the owner's call (W4). At merge time the only failing check was the Workers Builds placeholder below. |
| Diagrams commit | Done, committed as `4f9ad66` (no longer the head: the plan revision, LICENSE, review visuals and review-round commits followed it) | GitHub API, 2026-11-22: the commit adds `docs/plan/step-00.svg` … `step-11.svg`, `scripts/plan-diagrams.ts` and `docs/plan.zip`, embeds the diagrams in this file, and touches `tsconfig.json`. The owner's push of the diagram work **did** complete; nothing exists only on his Mac or only in the zip. The zip's SVGs are byte-identical to the ones in `docs/plan/`. |
| CI on the branch head | GitHub Actions: **pass** on the branch head at approval; failed on two docs commits | GitHub API check runs, read 2026-11-22: the `check` runs failed on `3e049b5` and `ea4ffe0` (Biome `noSvgWithoutTitle`: the architecture SVG had no `<title>` until `8377ec1`) and passed on every other head, including the head approved in round 3. `28c72ba` has one `check` run (push only; the PR did not exist yet); later heads have two (push and pull request). The two failures were real lint failures on docs commits, fixed by the next commit, not code failures. |
| Cloudflare Workers Builds check | **Failing** on every head since `4f9ad66` (latest build ids are on each check run) | GitHub API check runs. The failure detail lives in the owner's Cloudflare dashboard, which this review could not open. Repository-side explanation: the repo contains **no** wrangler config, no Worker entry point and no web app, so the connected Worker has nothing deployable yet. The owner-linked earlier build (`c292b03d`) is not the latest build. |
| Cloudflare Worker `news-that-is-fit-to-scrape` | Exists as a dashboard service; **role not yet decided** | Created by hand by the owner and connected to this repo through Workers Builds (that is why its check runs on the pull request). It is **not** the Temporal worker: Temporal workers need real Node.js and cannot run on Cloudflare Workers. Its plausible future job is serving the published edition (compare Step 10). Until it has a job, treat it as a placeholder; its failing builds are expected, not a defect in this codebase. |
| Independent re-verification (takeover review) | Done, read-only, 2026-11-22 | Repository tree (88 entries, zero `.js` files), commit list, pull request and check runs read through the GitHub API; the branch's `plan.md` was byte-identical to the copy this review started from (sha256 `ce60ca5d…`) at review time; it has since been revised (`6d506db`, review round 1 and its follow-up). Code inspected statically. `pnpm check` was **not** re-run in the review environment, and the opt-in live test was not re-run (it needs Ollama on the owner's Mac); both rest on the Mac records above and, for the test suite, on the CI runs on the exact head commit. |
| Review rounds 1-3 (lil-b-luv-coding) | **Approved** in round 3; merged (W4) | README images use relative paths; `listSources` deactivates sources dropped from the code list; `summarizeStory` saves the summary before reading token usage; feed text decodes numeric entities; unused `@temporalio/client` and `zod` removed from the worker. Two new tests (37 in all). A follow-up commit the same day deleted `docs/plan.zip` and made a missing edition draft fail non-retryably (`EditionNotRendered`); Markdown escaping of model output is recorded in 0.4 and deferred to Step 4. Round 2 found the fix-round texts overstated the CI history; the owner's correction commit and the round-3 approval closed the review |
| Merge into `master` | **Done:** PR #14 merged 2026-11-22 (see the Pull request row above) | GitHub API, 2026-11-22 |
| Step 4 (edition workflow + vocabulary) | **Merged:** PR #15 into `master` 2026-11-24 (merge commit `5fe3a8f`) | PR #15 and the Step 4 results table in Section 5: the first real edition (2026-11-22) produced 20 stories / 20 summaries with `missingSources` empty, over 191 history events in 10m 21s; `llm_calls` averaged 30,766 ms/story (min 20,379 / max 40,538); the kill test passed ×3 with the completeness re-run at 20 == 20 == 20; the test suite stands at 56 passed + 1 skipped |
| Step 5 (progress, approval, console) | Built on branch `step-5-console-approval`; **in review as PR #16** | PR #16 and the Step 5 results table in Section 5: three real editions run through the console/CLI against the local dev server (approve → published; reject → not published; 45-second timeout → auto-published, 20 stories each); the Step 4 replay test still passes via the 'auto' default; the test suite stands at 86 passed + 1 skipped (local `createLocal` frame after the Lily-review fix round below; CI is the arbiter for the committed `createTimeSkipping` frame) |
| Step 6 (daily schedule, unattended, local) | Built on branch `step-6-daily-schedule`, stacked on Step 5; **in review as PR #17** | PR #17 and the Step 6 results table in Section 5: the schedule upsert created then updated the `daily-edition` schedule (06:30 America/Toronto, SKIP, 12-hour catch-up) on a persistent dev server; a 1-minute test schedule fired on its own and published that day's edition; two backfills produced the 2026-11-20 and 2026-11-19 editions (20 stories each) while running on 2026-11-24; the schedule and history survived a server kill/restart on the same `--db-filename`; the test suite stands at 106 passed + 1 skipped (local `createLocal` frame after the stack merge and the Lily-review fix round below; CI is the arbiter for the committed frame). The LaunchAgent install on the owner's Mac and the two-mornings check are still pending owner action |

**The same state, in the five categories the takeover review (2026-11-22) used:**

- **Implemented and verified.** The repository state itself: branch `rebuild/typescript` with the commits above (the Phase One code commits, the plan record and diagrams, the takeover-review plan revision, the MIT LICENSE, the review visuals and the review-round fixes); the pnpm workspace layout; zero `.js` files in the tree; every Phase One file the steps describe is present. GitHub Actions executed the suite on the final commit and passed (install, type check, lint, tests), and a static count of the test files reconciles with the recorded tally: 35 runnable cases, plus the 1 opt-in live test that skips itself (37 runnable cases after review round 1 added two tests). Pull request #14 was merged into `master` on 2026-11-22. The 12 step diagrams are present, valid XML, and their statuses match this section; the Step 9 diagram's corrected flow (deleting the namespace and account applies to options A and B only) is in the committed version.
- **Present but not verified as working.** The activities' runtime behavior as re-checked by this review: the code was inspected statically and matches the design in Sections 4–5 (canonicalization, Jaccard grouping at 0.5, the bilingual summary schema, publish-at-most-once per date), but `pnpm check` was not re-run in the review environment, the opt-in live test was not re-run (it needs Ollama on the owner's Mac), and the worker quick-start (`ping` returns `pong`) rests on the README and the Mac records in the table above.
- **Partially implemented.** The product: every edition building block exists as a tested activity, and Step 4 (in PR #15) adds the `dailyEditionWorkflow` that runs a whole edition — `ping` is no longer the only workflow — but there is still no schedule, approval step, console or audio. The Step 1 playground exists only on the owner's Mac. The Cloudflare Worker exists as a connected dashboard service with nothing to deploy.
- **Missing or blocked.** A working Cloudflare deployment (builds failing; no deployable Worker code in the repo — and no job for one yet). The v1 vocabulary feature is no longer missing: it was built in Step 4 (PR #15).
- **Inaccessible and therefore unknown.** The Cloudflare dashboard and the Workers Builds logs, which need the owner's own login: the exact build failure reason, and whether the Worker serves anything today, are unknown. The owner-linked build (`c292b03d`) is not the latest; each new head gets a new failing build, whose id is on its check run.

### 0.3 What Phase One still needs

**Must-haves:**

| # | Must-have | State |
|---|---|---|
| M1 | Every test passes | **Done.** One grouping test was failing because of bad test data; fixed. |
| M2 | Tests never touch real data | **Done.** The `ping` test was opening the real database; fixed and re-checked. |
| M3 | The README says only what is true | **Done.** It used to describe the finished product in the present tense. |
| M4 | The activities work against the real world, not only fixtures | **Done.** `apps/worker/test/live.test.ts`, opt-in. |
| M5 | This plan matches reality | **Done** in this update. |
| M6 | Step 3 work is committed | **Done:** `4ec2ce1` |
| M7 | CI passes on the final commit | **Done** for `4ec2ce1` (run 44999189380), re-verified on `4f9ad66` in the takeover review, and passing on the branch head at approval; the `check` runs failed on `3e049b5` and `ea4ffe0` (Biome `noSvgWithoutTitle`: the architecture SVG had no `<title>` until `8377ec1`) and passed on every other head, including the head approved in round 3. The separate Cloudflare Workers Builds check fails on every head — a deployment placeholder issue (0.2), not a Phase One code failure. |
| M8 | Pull request opened, reviewed and merged | **Done:** opened as #14, reviewed in three rounds (changes requested in rounds 1-2, approved in round 3) and merged 2026-11-22 at the owner's call (W4). |

**Safe to move to a later phase:**

| Item | Evidence | Where it goes |
|---|---|---|
| The local model sometimes states things the source doesn't say | See 0.4 | Step 8's self-check; the optional quality experiment in Section 7 |
| Story grouping misses the same event under different headlines | See 0.4 | A later phase (Section 8) |
| The Chinese feed is sometimes unreachable from Node | See 0.4 | Step 4's retry policy |
| Only 1 of 7 sources is Chinese | The source list | A later phase; it matters for the Mandarin goal |
| The repo has no license | `gh repo view` | **Done:** the W6 decision was MIT; the LICENSE was added 2026-11-22 (`f8f0b3d`) |
| Two stale Dependabot branches on GitHub | `git ls-remote` | Cleanup after merging (W5) |
| No product-demo GIFs yet | Nothing worth filming until Step 4 | **Done in Step 4 (PR #15):** `docs/crash-and-resume.gif` and `docs/edition-history.gif` are recorded and shown in the README's "See it work" section |
| The Cloudflare Worker has no job yet, and its Workers Builds check fails | Section 0.2: no wrangler config, Worker entry point or web app exists in the repo | Decide its role when a public surface is chosen (Step 10 / Section 8). Until then its failing builds are expected; pausing the Workers Builds connection is the owner's dashboard call. |
| `docs/plan.zip` duplicated the 12 SVGs stored beside it in `docs/plan/` and carried `__MACOSX/` metadata files | Tree listing, 2026-11-22 (byte-identical, verified in the takeover review) | **Deleted** in the review round 1 follow-up commit; `docs/plan/` is the only copy now |

### 0.4 Known limits, with evidence

- **Summary accuracy.**
  - In the first live run, the source said "the tech executives loudly calling for Jensen Huang's return", and the summary said "Nvidia executives have publicly called for CEO Jensen Huang to return". That changes who is speaking.
  - In Step 0, one of three summaries added a claim its excerpt didn't contain.
  - The model also translated the brand name Signal into Chinese (信号).
  - Nothing is published to readers in Phase One, so this doesn't block it.
- **Story grouping.** Tested on the day's real feeds (48 articles from the last 72 hours):
  - It merged one true pair ("Meta's Muse Charm might cost $300" from two outlets) and made no wrong merges.
  - It missed two same-event pairs with different wording: similarity 0.36 and 0.14, against a threshold of 0.5.
  - Very short headlines that share half their words do merge. A test documents this.
  - The threshold stays at 0.5. A wrong merge gives a summary that mixes two events, which is worse than a duplicate story.
- **The Chinese feed (量子位).** With default settings, Node's `fetch` timed out connecting to it twice, then succeeded in the next 5 attempts that were observed, taking 3–6 s each. `curl` never failed.
  - If it keeps failing in Step 4, raising Node's per-address connection attempt time helped in a small test: `net.setDefaultAutoSelectFamilyAttemptTimeout(2500)`.
- **Feed quirks handled in the code:**
  - TechCrunch returns 403 without a User-Agent header.
  - OpenAI's feed holds 1,421 items and Hugging Face's 915, so `fetchFeed` keeps only items from the last 48 hours, at most 30 per feed.
- **Edition rendering did not escape model output — fixed in Step 4 (PR #15).** In Phase One, summaries were interpolated into the edition Markdown as-is: a summary containing `##` or a Markdown link would change the rendered layout. Nothing was published to readers in Phase One, so it did not block it, and the escaping rules were deferred to the Step 4 work (PR #14 review, nit 11). Step 4 landed the escaping in `renderEditionMarkdown` (`packages/core/src/render.ts`): the model-produced fields — `headlineEn`, `headlineZh`, `summaryEn`, `summaryZh`, and each vocabulary item's `term`, `definitionEn` and `glossZh` — are backslash-escaped so Markdown structure in model text (headings, links, emphasis) renders inert, while the template's own Markdown, source names/URLs, the date and the missing-sources line are untouched and CJK text passes through unchanged. Unit tests in `packages/core/test/render.test.ts` cover the escaped fields.

### 0.5 Next actions, in order

**W1. Commit the Step 3 work** (done: `4ec2ce1`) on branch `rebuild/typescript`. One commit is fine. An example message:

```text
Add the newsroom activities, database and tests (plan Step 3)

- packages/core: source list, URL canonicalizer, title-based story grouping,
  edition renderer, summary schema, SQLite schema and migration (Drizzle)
- apps/worker: activities for feeds, stories, summaries and editions, built by
  a createActivities(deps) factory so tests can replace the database, the
  model, fetch and the clock
- 35 tests on trimmed real feed fixtures and a mock model, plus an opt-in
  live test (NEWSROOM_LIVE=1) against real feeds and the local model
- README and plan.md updated to describe Phase One as it actually stands
```

**W2. Push, then watch CI** (done: CI passed on `4ec2ce1`, run 44999189380). Do not call Phase One complete until the run is green.

- The most likely failure is the SQLite library on Linux. It ships a Linux binary, so this should work, but it has never run there.
- If CI fails, fix it on the branch and push again.

**W3. Open the pull request** (done: [#14](https://github.com/LuckyP86H/News-That-Is-Fit-to-Scrape/pull/14)) from `rebuild/typescript` into `master`. Suggested title: `Phase One: replace the 2019 app with a TypeScript 7 + Temporal foundation`. A description to adapt:

```markdown
## What this does
Replaces the 2019 Express/MongoDB bootcamp app with the foundation of a
bilingual (English and Mandarin) AI newsroom built on Temporal.
The old code is preserved at the tag `legacy-2019`.

## What's in it
- A pnpm workspace on TypeScript 7 and Node 24, with Biome, Vitest and CI
- `packages/core`: source list, pure helpers, SQLite schema
- `apps/worker`: Temporal activities (fetch feeds, group stories, summarize
  with a local LLM, render and publish an edition) and a worker
- 35 tests, plus an opt-in live test against real feeds and the local model

## What's not in it
No edition workflow, schedule, approval step, web UI or audio yet. The only
workflow is a placeholder `ping`. See plan.md, Step 4 onward.

## How to review
About 3,350 of the changed files are the old app's committed `node_modules`
being deleted. Review commit by commit: the new code is about 1,500 lines
under `apps/` and `packages/`.

## How to verify
nvm use && pnpm install && pnpm check
Optional, needs Ollama: see "Run it" in the README.

## Known limits
Local-model summaries can misstate the source; story grouping compares
headlines only; one Chinese source. Details in plan.md, Section 0.4.
```

**W4. Owner reviews and merges.**

Merge prerequisites (checked in the takeover review, 2026-11-22; updated after review round 1):

- Review the commits by group: 2 code (`28c72ba`, `4ec2ce1`), plan record and revision (`b008b86`, `6d506db`), diagrams (`4f9ad66`), LICENSE (`f8f0b3d`), visuals (`3e049b5` … `e0864fd`), and the review round 1 fixes. Most changed files are the old app's committed `node_modules` being deleted.
- GitHub Actions checks must be green on the branch head. History: the `check` runs failed on `3e049b5` and `ea4ffe0` (Biome `noSvgWithoutTitle`: the architecture SVG had no `<title>` until `8377ec1`) and passed on every other head, including the head approved in round 3.
- The one failing check (Cloudflare Workers Builds) is understood: the dashboard Worker has no deployable code in this repo yet (0.2). It does not block this merge.
- Merging is the owner's call. Nothing in this plan merges it for them.

Then:

- Use a merge commit, not a squash. It keeps the Step 2 and Step 3 commits as a record of how the project was built.
- Then delete the `rebuild/typescript` branch.

**W5. After merging:**

- Check that the Dependabot alert count dropped.
- Delete the two stale remote branches, `dependabot/npm_and_yarn/ajv-6.12.6` and `dependabot/npm_and_yarn/lodash-4.17.21`. They patch the old app.
- Update the state table in Section 0.2.

**W6. Owner decisions before Phase Two:**

- Start Phase Two (Steps 4–6) as planned?
- Approve any paid experiment in Section 7? The default is none.
- Add a license? **Decided 2026-11-22: MIT** (added as `f8f0b3d`). Without one, a public repo is "all rights reserved".
- Any new goals for Section 8?

**W7. Start Phase Two at Step 4** on a new branch, for example `feature/edition-workflow`.

### 0.6 Handoff brief for the next agent

**What you receive:**

- **The repo:** `github.com/LuckyP86H/News-That-Is-Fit-to-Scrape`, branch `rebuild/typescript`, or `master` once W4 is done.
- **This file.** Read Section 0, then Section 2.3 (decisions that prevent rework), then the step you are working on.
- **The README,** for how to run things.

**What is on the owner's Mac but not in the repo:**

| Thing | State on the Mac | To recreate it elsewhere |
|---|---|---|
| Node 24 | Installed with nvm (24.22.3). The default is still Node 26. | `nvm install 24`, then `nvm use` in the repo |
| pnpm 12 | Installed | Install pnpm 12 |
| Temporal CLI 1.10.1 | Installed with Homebrew | `brew install temporal` |
| Temporal dev server | **Not running permanently.** It was started by hand, in memory. | `temporal server start-dev` |
| Temporal `local` profile | In Temporal's own config file, in the owner's home folder | `temporal config set --profile local --prop address --value localhost:7233` |
| Ollama and the `newsroom-qwen` model | Installed. Cloud models are blocked until the next reboot. | `ollama pull qwen3.5:9b`, then `ollama create newsroom-qwen -f ops/ollama/Modelfile` |
| Step 1 playground | `~/Downloads/projects/temporal-playground/` | Reference only; not needed |
| Earlier research files | `~/Downloads/` (four Markdown files) | Background only; Appendix B lists their corrections |

**Check your starting point** before changing anything:

```sh
nvm use && pnpm install && pnpm check
# expect: exit 0, 37 tests passed, 1 skipped
```

**Rules:**

- **Spend nothing.** Don't sign up for anything, add a card, or start paid work without the owner's explicit approval for that item (Section 6).
- **The repo is public.** Commit no secrets, no personal paths and no full article text.
- **Commit, push and open pull requests only when the owner asks.**
- **Finish a step before starting the next:** do it, run its checks, and record the results under that step. Never mark something done that you didn't run.
- **Don't widen the scope.** New ideas go into Section 8 as candidates, not into the steps.
- **Keep the toolchain:** Node 24, pnpm, Biome, and no tool that needs TypeScript's compiler API (Section 2.1).
- **Workflow files may not import the banned list** — key `node:` modules (`node:fs`, `node:crypto`, `node:child_process`), the database, or the LLM and feed libraries. Biome's `noRestrictedImports` enforces exactly that list for `apps/worker/src/workflows/**` (verified in the takeover review). It is a lint rule, not a runtime sandbox, so the discipline still matters.

**Where to continue:** W1–W4 are done: pull request #14 was approved in review round 3 and merged into `master` on 2026-11-22 at the owner's call (Section 0.5). Step 4 was merged as pull request #15 on 2026-11-24. Step 5 is built and in review as pull request #16; Step 6 is built on top of it and in review as pull request #17 — its remaining items are owner actions on the Mac (install the LaunchAgents from `ops/launchd/`, then the two-mornings unattended check). Step 7 (Temporal Cloud) is not started and needs the owner's explicit go-ahead, because sign-up puts a card on file. The W5 post-merge cleanup is still open.

---

## 1. The project in one page

**What you build.** A "newsroom" that runs every morning:

1. Collects AI news from RSS feeds.
2. Merges duplicate articles into stories.
3. Has a local LLM write a short summary of each story in English and Chinese.
4. Waits for your approval, then publishes the day's edition.

Every step runs inside Temporal workflows. A small Next.js console on your Mac shows progress and lets you approve, reject, or re-run an edition.

**Why this project teaches Temporal.** Each feature forces you to use one core Temporal idea:

| Newsroom feature | Temporal idea you learn |
|---|---|
| Fetch 7 feeds in parallel when one of them is broken | Activities, retry policies, non-retryable errors, partial failure |
| The local LLM takes tens of seconds per story | Timeouts, heartbeats, a separate task queue limited to one task at a time |
| Kill the worker mid-edition, and it carries on where it stopped | Durable execution and replay |
| A progress bar and an "Approve" button | Queries, Updates (with validators), `condition` with a timeout |
| An edition every morning, even after the Mac slept through 06:30 | Schedules, catch-up window, overlap policy, backfill |
| Change the edition format while an edition is waiting for approval | Determinism, patching, replay tests |
| Move from your Mac to Temporal Cloud and back | Namespaces, API keys, environment profiles, cutover |
| Stretch: an on-demand "deep dive" research agent | Durable AI agents with Temporal's AI SDK integration |

**What it costs: $0 as built.** Everything runs on your Mac: an Apple M3 with 24 GB of RAM and 195 GB free. The LLM runs locally in Ollama, and Temporal runs on its free local dev server. Anything paid is optional and needs your approval first (Sections 6 and 7).

**Phases.** Only Phase One is committed scope. The later phases are the current best roadmap, and can change when new goals are defined (Section 8).

| Phase | Steps | What it delivers | State |
|---|---|---|---|
| **One: foundation** | 0–3 | Toolchain, TypeScript workspace, data model, tested newsroom activities | Built; wrap-up in Section 0.5 |
| **Two: the Temporal core, local** (proposed) | 4–6 | The edition workflow, approval through a small console, a daily schedule — v1's first usable version (Section 7.1) | Step 4 merged (PR #15); Step 5 built, in PR #16; Step 6 built, in PR #17 (LaunchAgent install + two-mornings check pending owner action on the Mac) |
| **Three: running live** (proposed) | 7–9 | Temporal Cloud, changing code safely, and the decision to leave or stay | Not started. Step 7 needs your go-ahead, because sign-up puts a card on file. |
| **Later** | 10–11, plus Section 8 | Stretch goals, the retrospective, and goals not yet defined | Not committed |

Effort is an estimate: Phase Two is about two weeks of evenings, and the core Temporal skills (Steps 1 and 4–8) about four.

---

## 2. Decisions

One recommendation per area. "Health" means the project is maintained, used, and has open support channels.

### 2.1 The stack

| Area | Choice | Why it fits | Trade-off / watch out |
|---|---|---|---|
| Orchestration | **Temporal**, TypeScript SDK 1.26 | It's the project's purpose. Durable execution suits multi-step LLM pipelines, and Temporal's own 2026 focus is "durable AI". Official Vercel AI SDK integration. MIT-licensed, ~7.5M weekly npm downloads for the client, a public forum and Slack. $0 locally. | Learning curve (determinism rules). Workers must run on real Node.js. |
| Temporal server | **Local dev server** (CLI 1.10.1, already installed) → **Temporal Cloud** for at most 90 days → **local dev server with a database file** | $0. The same APIs everywhere. Switching servers is a one-line profile change (Section 2.3). | The dev server isn't meant for production use, and it runs only while your Mac is awake. That's acceptable for a personal project. |
| Language | **TypeScript 7.0** (the npm `latest` tag is 7.0.2; released 2026-07-08), across the whole repo | A native compiler, 8–12× faster. Next.js 16 supports it for build-time type checking. Temporal requires TypeScript 5.7 or later. Large, open community (Microsoft, GitHub). | 7.0 has **no programmatic compiler API** (7.1 will add a new one). Avoid tools that need it: ts-node, typescript-eslint. See 2.2. |
| Runtime | **Node.js 24 LTS** (24.12 or later) | Temporal's README lists Node 20, 22 and 24 as officially supported. Node 24 can run `.ts` files directly through built-in type stripping, stable since 24.12, so no ts-node or tsx is needed. It's a Maintenance LTS until 2028-04-30. | This Mac defaults to Node 26 (Active LTS), which Temporal doesn't list yet. Pin 24 with nvm and `.nvmrc`. |
| Package manager | **pnpm 12** workspaces (12.18 is installed) | It's already installed, and the sibling projects use it. By default it blocks install scripts and packages less than a day old, which protects against supply-chain attacks like the LiteLLM compromises earlier this year. | You must approve the build scripts of `@swc/core` (Temporal's workflow bundler) and `esbuild`. |
| Lint + format | **Biome 2.6** | Doesn't depend on the TypeScript compiler API, so TS 7 doesn't affect it. One fast tool; ~30M weekly downloads. | Fewer type-aware rules than typescript-eslint, which would need a TypeScript 6 alias under TS 7. |
| Tests | **Vitest 5** + **`@temporalio/testing`** | Vitest is the standard TypeScript test runner, and does its own TypeScript transform, so TS 7 doesn't matter. Temporal's test kit gives time-skipping workflow tests and replay tests. | Temporal's samples use Mocha; Step 1 proves Vitest works. The time-skipping server is Java-based and needs Rosetta 2 on Apple silicon (installed). |
| Storage | **SQLite** file + **Drizzle ORM** 0.45 + **better-sqlite3** 13 | $0, nothing to operate, a typed schema and migrations. Workflows pass IDs, not article text. Both libraries are very widely used (50M and 18M weekly downloads). | One machine only. Drizzle hasn't reached 1.0. Use WAL mode, because the worker writes while the console reads. |
| LLM runtime | **Ollama** (app 0.40.16 is running) with **`qwen3.5:9b`** | $0, private, no rate limits. Qwen 3.5 covers 201 languages and has a 256K context window. The 7 GB download fits comfortably in 24 GB of RAM. Slow enough that heartbeats and timeouts genuinely matter. | Quality is below frontier models. You must set the context length and turn off "thinking" mode (Step 0). |
| LLM client | **Vercel AI SDK 7** + **`ollama-ai-provider-v2`** 4.1 | The AI SDK is the standard TypeScript LLM layer, and Temporal's AI integration builds on it. This provider uses Ollama's native API, which honors `think: false`. It declares AI SDK 7 compatibility. | The provider is community-maintained by one person. Keep it in a single module. The fallback is the official `@ai-sdk/openai-compatible` (Step 0). |
| Feed parsing | **feedsmith** 3.1 | Active (released 2026-11-18), TypeScript-first, MIT. It both parses and *generates* RSS, Atom and JSON Feed, including podcast tags, which the edition's own RSS feed needs. | Smaller community than `rss-parser`, but `rss-parser` hasn't had a release since April 2023. |
| HTTP | Node's built-in `fetch` with `AbortSignal.timeout` | No dependency | — |
| Console UI | **Next.js 16** (App Router), local only | It's in the company stack. Server actions make a natural Temporal client, and Temporal has an official Next.js sample. Supports TS 7. Huge community. $0 locally. | Local only after you leave Cloud. Keep it to 3–4 pages. |
| Observability | **Temporal Web UI** + an `llm_calls` table | Built in, $0 | Add Langfuse Cloud Hobby (free, no card) only if you start iterating on prompts (Step 10). |
| CI | **GitHub Actions** | The repo is public, and standard GitHub-hosted runners are free for public repos | Public repo: never commit API keys. |
| Public edition (optional) | **GitHub Pages** | Free for public repos | Publish short summaries and links only (copyright). |
| Worker placeholder | **Cloudflare Worker `news-that-is-fit-to-scrape`** (created by hand in the dashboard, connected to this repo through Workers Builds) | It reserves the service name and the repo connection for a possible future public surface, if GitHub Pages isn't the choice. | It is **not** the Temporal worker, and never can be: Temporal workers need real Node.js and cannot run on Cloudflare Workers. With no Worker code or wrangler config in the repo, its builds fail (Section 0.2) — expected until it has a job, at Step 10 at the earliest. Don't debug the builds before then. |
| README demo GIFs | **VHS** (terminal recordings) + **Playwright + ffmpeg** (browser recordings), driven by one `pnpm gifs` script | Recorded from the real running system, so they can't drift from reality. Re-run after each feature step. VHS is MIT-licensed and scripts recordings as text "tapes". Playwright + ffmpeg is the pattern Burger-Logger already uses. All free. | ffmpeg and VHS aren't installed yet (Homebrew). Playwright downloads a browser on first run. The GIFs go into a public repo (see the README GIFs section). |

**Deliberately left out** (chosen under the original zero-cost rule; Section 7 revisits the cost-based exclusions now that the rule is relaxed):

- **Trigger.dev, BullMQ, Cloudflare Workflows:** Temporal is the decision.
- **NestJS:** Next.js server actions already act as the Temporal client. If you want NestJS practice later, Temporal's `nestjs-exchange-rates` sample shows the pattern.
- **GraphQL and gRPC:** no boundary here needs them. Temporal already uses gRPC internally.
- **Postgres, Redis, Docker:** SQLite is enough.
- **LiteLLM:** a Python gateway this project doesn't need, compromised twice in 2026.
- **LangSmith:** Langfuse is the optional choice instead.
- **Jev:** priced per token, which breaks the zero-cost rule.
- **OpenRouter:** its free tier allows only 50 requests a day without buying credits. Keep it as a fallback only (Section 6).
- **Paid hosting:** not needed.
- **Oracle Cloud Always Free:** see Step 9.

### 2.2 Compatibility checks

Each check is either already done here or done in the step named.

| Combination | Status | What to do |
|---|---|---|
| TS 7 ↔ Temporal SDK types | Temporal requires TypeScript 5.7+. Its own hello-world sample is still on TypeScript 6, with ts-node. TS 7 is a port of TS 6 and compiles code that's clean under 6.0 the same way. | Prove it in Step 1: `tsc --noEmit` on the ported hello-world must be clean. |
| TS 7 ↔ ts-node / typescript-eslint | Both need the compiler API that 7.0 doesn't ship | Don't use them. Run `.ts` with Node 24, and lint with Biome. |
| TS 7 ↔ Next.js 16 | Supported. `next build` uses the project's own `tsc` command-line tool. | Nothing, apart from the CSS note in Step 5 |
| TS 7 removed options and new defaults | `baseUrl`, `moduleResolution: node`, `target: es5` and AMD/UMD output are gone. `strict` is on by default. **`types` now defaults to `[]`**. | Set `"types": ["node"]` explicitly (Step 2). |
| Node 24 type stripping ↔ your code | Only "erasable" syntax is allowed: no `enum`, `namespace` or constructor parameter properties. Relative imports need the `.ts` extension, and type-only imports need `import type`. | Enforce it with the tsconfig flags in Step 2. |
| Node 24 type stripping ↔ Temporal's workflow bundler | Workflows are bundled by webpack + SWC, which compile TypeScript themselves. Temporal's `fetch-esm` sample is the reference for an ESM setup. | Prove it in Step 1. Fallback: compile with `tsc` to `dist/` and run JavaScript. |
| Node 24 ↔ AI SDK 7, better-sqlite3 13, Next.js 16, Temporal's AI plugin | They need Node ≥ 22, ≥ 22, ≥ 20.9 and ≥ 22.12 respectively | All fine on Node 24 |
| pnpm 12 ↔ install scripts | `@swc/core` and `esbuild` have postinstall scripts. better-sqlite3 13 and Temporal's native core don't. | Approve those two builds through pnpm's `allowBuilds` setting (Step 2). |
| pnpm ↔ Temporal workflow bundling | The bundler must be able to resolve `@temporalio/workflow` from the worker package | List it as a direct dependency of the worker |
| Temporal time-skipping tests ↔ Apple silicon | The test server is Java-based and "not supported on ARM", but runs under Rosetta 2. It downloads on first use. | Rosetta is installed. The first test run needs network access. |
| AI SDK 7 ↔ `ollama-ai-provider-v2` | Its peer dependencies are `ai ^7`, `zod ^4`. Its README lists streaming, tools and thinking mode. **Structured output isn't documented.** | Smoke test in Step 0 |
| Ollama context length | The docs disagree: one says a 4K default, another sets it by available VRAM. Prompts with several excerpts need more. | Set `num_ctx` 16384 in a checked-in Modelfile (Step 0) |
| Ollama app ↔ Homebrew `ollama` CLI | The app's server is 0.40.16, but the Homebrew CLI is 0.13.5 (it prints a mismatch warning) | Run `brew upgrade ollama`, or uninstall the formula and use the app's CLI (Step 0) |
| Temporal AI plugin ↔ AI SDK | `@temporalio/vercel-ai-sdk` 2.0.0 declares a peer dependency on `ai ^7.0.127` | Fine (Step 10 stretch) |
| Next.js ↔ native modules (better-sqlite3, the Temporal client) | Server-side native packages must not be bundled | Check the official Temporal Next.js sample's config (Step 5) |
| `brew services start temporal` | It runs `start-dev` **without** a database file, so everything is lost on restart | Don't use it for the daily setup. Step 6 adds a LaunchAgent that uses `--db-filename`. |

### 2.3 Decide now, to avoid rework later

1. **Node 24, not 26**, for everything in the repo.
2. **No compiler-API tools** (ts-node, typescript-eslint). Run TypeScript with Node and lint with Biome.
3. **Connect through environment profiles from the first line of code.** Load the connection with `@temporalio/envconfig` (`loadClientConnectConfig()`), picking `TEMPORAL_PROFILE=local` or `cloud`. Moving to Cloud and back then requires no code changes.
4. **Workflows pass IDs, never article text.** Temporal caps a request at 2 MB and a workflow history at 50 MB.
5. **Make side effects idempotent at the point they happen.**
   - A summary is keyed on (story, prompt version).
   - An edition is published at most once per date.
6. **The edition date comes from the schedule's scheduled time, not from "now"**, so backfills get the right date (Step 6).
7. **The LLM gets its own task queue** (`llm`), limited to one task at a time, from the start.
8. **Secrets stay out of the public repo.**
   - The Temporal Cloud API key lives only in Temporal's profile file, outside the repo.
   - `.env*` and `.data/` are gitignored.
9. **Sign up for Temporal Cloud only after Step 6 works locally.** The 90-day clock starts at sign-up.
10. **When nobody approves:** the edition auto-publishes after a timeout (2 hours by default) — decided in Step 5; the alternative was leaving it as a draft.
11. **V1 is the bilingual edition plus one learning feature** (decided 2026-11-22, Section 7.1): every story carries a short key-vocabulary list. Summaries in two languages alone would only be a translated digest. The podcast and the other learning features stay in Section 8 until v1 is in daily use.

---

## 3. Where things start (checked 2026-11-22)

This is the state before Step 0, kept for context. Section 0 has the current state.

**The repo.** It's the 2019 bootcamp app: Express 4, Mongoose 5 on MongoDB, Cheerio, Handlebars and jQuery, all JavaScript. It's broken in several ways:

- Hacker News no longer uses the `.storylink` class it scrapes.
- Every insert fails validation, because the required `summary` field is never set.
- `server.js` connects to MongoDB twice, and the second call always targets localhost.
- A case mismatch in a `require` path (`Article.js` versus the file `article.js`) breaks it on Linux.
- Its hosting (Heroku's free tier, mLab) no longer exists.

There are no tests and no TypeScript. The repo is **public** on GitHub. Nothing in it is worth porting except the idea: show news, save it, annotate it.

**The Mac.**

| Item | State | Action |
|---|---|---|
| Hardware | Apple M3, 24 GB RAM, 195 GB free, macOS 26.6 | — |
| Node | nvm installed. Node 26.13.1 is the default; 22.14 and 23.9 are also installed. | `nvm install 24` (Step 0) |
| pnpm | 12.18.0 (standalone install) | — |
| Temporal CLI | 1.10.1 (Server 1.32.2, UI 2.56.4) via Homebrew. Your dev server is running on 7233/8233. | — |
| Ollama | The app (server 0.40.16) is running. The Homebrew CLI is an old 0.13.5. Models present: llama3.2, qwen2.5-coder, deepseek-r1:8b, nemotron-3-nano:30b, plus one `:cloud` model. | Fix the CLI, pull `qwen3.5:9b`, and avoid `:cloud` models (Step 0) |
| Rosetta 2 | Installed | — |
| gh CLI | Logged in as the repo owner (`repo` and `workflow` scopes) | Needed only for CI and Pages |
| Docker | Installed | Not needed for this plan |

**The 17 November research files** (`~/Downloads/README.md`, `PLAN.md`, `CONCEPT-MAP.md`, `26nov17-temporal-where-to-apply.md`) are still useful background. Their `starter/` project isn't on this Mac, so Step 1 uses Temporal's official samples instead. Appendix B lists the corrections to them.

---

## 4. Architecture

### 4.1 Components

```mermaid
flowchart LR
  subgraph Mac["Your Mac: Apple M3, 24 GB"]
    subgraph Console["«component» Newsroom console: Next.js 16"]
      CPages["Today, edition and run pages"]
      CActions["Server actions: run, approve, reject"]
    end
    subgraph WorkerProc["«component» Worker process: Node 24"]
      WMain["Worker on task queue newsroom<br/>workflows + I/O activities"]
      WLlm["Worker on task queue llm<br/>summarizeStory, one at a time"]
    end
    Ollama["«component» Ollama<br/>qwen3.5:9b, num_ctx 16384"]
    DB[("SQLite<br/>.data/newsroom.db")]
    DevServer["Temporal dev server<br/>.data/temporal.db"]
  end
  CloudNs["Temporal Cloud namespace<br/>only during the 90-day window"]
  Feeds["RSS feeds"]
  GhPages["GitHub Pages<br/>optional, Step 10"]

  CActions -->|"start, query, update"| DevServer
  CActions -.->|"same calls when profile is cloud"| CloudNs
  WMain -->|"poll for tasks"| DevServer
  WLlm -->|"poll for tasks"| DevServer
  WMain -.->|"poll when profile is cloud"| CloudNs
  WLlm -.->|"poll when profile is cloud"| CloudNs
  WMain -->|"HTTP GET"| Feeds
  WMain -->|"SQL"| DB
  WLlm -->|"SQL"| DB
  WLlm -->|"HTTP to localhost:11434"| Ollama
  CPages -->|"SQL read"| DB
  WMain -.->|"git push, optional"| GhPages
```

### 4.2 Where Temporal runs over time

```mermaid
flowchart LR
  L1["Steps 1 to 6<br/>local dev server<br/>in memory, then .data/temporal.db"] --> C["Steps 7 and 8<br/>Temporal Cloud namespace<br/>Cloud day 0 to day 80"]
  C --> A["Step 9, option A<br/>local dev server again<br/>permanent, $0"]
  C --> B["Step 9, option B<br/>shut down<br/>Cloud account deleted"]
```

### 4.3 One edition, end to end

```mermaid
sequenceDiagram
  autonumber
  participant Sch as Schedule, 06.30 Toronto
  participant WF as dailyEditionWorkflow
  participant IO as newsroom activities
  participant LLM as llm activities
  participant You as You, in the console

  Sch->>WF: start (scheduled time gives the edition date)
  WF->>IO: resolveEditionDate
  WF->>IO: fetchFeed for each source, in parallel
  IO-->>WF: N-1 succeeded, 1 failed and recorded as missing
  WF->>IO: clusterStories
  IO-->>WF: story IDs
  loop for each story (the llm worker runs one at a time)
    WF->>LLM: summarizeStory
    LLM-->>WF: done, with heartbeats while generating
  end
  WF->>IO: renderEdition as a draft
  You->>WF: query progress
  You->>WF: update approve
  WF->>IO: publishEdition, once per date
  WF-->>Sch: completed
```

### 4.4 Workflow design (pseudocode)

This is the shape Steps 4–5 build. It is TypeScript-flavored pseudocode, not finished code.

```ts
// Three activity proxies, each with its own options
const io    = proxyActivities<IoActivities>({ taskQueue: 'newsroom', startToCloseTimeout: '1 min', retry: { maximumAttempts: 3 } });
const feeds = proxyActivities<FeedActivities>({ taskQueue: 'newsroom', startToCloseTimeout: '30 s',
                retry: { initialInterval: '2 s', backoffCoefficient: 2, maximumAttempts: 4,
                         nonRetryableErrorTypes: ['FeedNotFound', 'FeedParseError'] } });
const llm   = proxyActivities<LlmActivities>({ taskQueue: 'llm', startToCloseTimeout: '5 min',   // about 3× the per-story time measured in Step 0
                heartbeatTimeout: '30 s', scheduleToCloseTimeout: '60 min', retry: { maximumAttempts: 3 } });

export async function dailyEditionWorkflow(input: { editionDate?: string; approval: 'required' | 'auto'; approvalTimeout: string }) {
  const state = { stage: 'starting', missingSources: [] as string[], storiesDone: 0, storiesTotal: 0 };
  let decision: 'approved' | 'rejected' | undefined;
  setHandler(progressQuery, () => state);
  setHandler(approveUpdate, () => { decision = 'approved'; },
             { validator: () => { if (state.stage !== 'awaiting-approval') throw new Error('not awaiting approval'); } });
  setHandler(rejectUpdate, (reason: string) => { decision = 'rejected'; });   // with the same validator

  const editionDate = input.editionDate ?? await io.resolveEditionDate();   // reads the schedule's scheduled time (Step 6)

  state.stage = 'fetching';
  const sources = await io.listSources();
  const fetched = await Promise.allSettled(sources.map((s) => feeds.fetchFeed({ sourceId: s.id })));
  state.missingSources = sources.filter((_, i) => fetched[i].status === 'rejected').map((s) => s.id);

  state.stage = 'clustering';
  const storyIds = await io.clusterStories({ editionDate });
  state.storiesTotal = storyIds.length;

  state.stage = 'summarizing';
  await Promise.allSettled(storyIds.map(async (id) => { await llm.summarizeStory({ storyId: id, promptVersion: PROMPT_VERSION }); state.storiesDone++; }));
  // A story whose summary keeps failing is left out of the edition. That isn't fatal.

  state.stage = 'rendering';
  await io.renderEdition({ editionDate, missingSources: state.missingSources });

  if (input.approval === 'required') {
    state.stage = 'awaiting-approval';
    const decided = await condition(() => decision !== undefined, input.approvalTimeout);
    if (!decided) decision = 'approved';   // your Section 2.3 #10 choice: auto-publish, or stop here as a draft
  }
  if (decision === 'rejected') { state.stage = 'rejected'; return state; }

  state.stage = 'publishing';
  await io.publishEdition({ editionDate });   // does nothing if this date is already published
  state.stage = 'published';
  return state;
}
```

```ts
// The LLM activity: heartbeats while it streams, and is idempotent per (story, prompt version)
export async function summarizeStory({ storyId, promptVersion }) {
  if (await db.summaryExists(storyId, promptVersion)) return;   // a retry after a crash skips finished work
  const articles = await db.articlesForStory(storyId);          // titles + excerpts, capped at ~6k tokens
  const ctx = Context.current();
  const result = streamText({ model: newsroomModel, output: Output.object({ schema: StorySummary }),
                              prompt: buildPrompt(articles), abortSignal: ctx.cancellationSignal });
  for await (const partial of result.partialOutputStream) ctx.heartbeat({ received: JSON.stringify(partial).length });
  const summary = await result.output;   // throws if the JSON doesn't match the schema, which triggers an activity retry (accessor confirmed in Step 0)
  await db.saveSummary(storyId, promptVersion, summary);
  await db.recordLlmCall({ storyId, model: MODEL, usage: await result.usage });
}
```

```ts
// Worker entry: one process, two workers, connection taken from the active profile
const config = loadClientConnectConfig();   // TEMPORAL_PROFILE=local or cloud
const connection = await NativeConnection.connect(config.connectionOptions);
const newsroom = await Worker.create({ connection, namespace: config.namespace, taskQueue: 'newsroom', workflowsPath, activities: { ...io, ...feeds } });
const llmWorker = await Worker.create({ connection, namespace: config.namespace, taskQueue: 'llm', activities: llm, maxConcurrentActivityTaskExecutions: 1 });
await Promise.all([newsroom.run(), llmWorker.run()]);
```

`StorySummary` is a zod schema: `headlineEn` (at most 12 words), `summaryEn` (at most 80 words), `headlineZh`, and `summaryZh` (at most 120 characters). An earlier draft of this section also listed a `sourceUrls` field; the built schema doesn't have one — source links come from the story's articles at render time. Step 4 extends the schema with the v1 `vocabulary` list (Section 7.1). The Step 0 smoke test confirmed this streaming pattern with `ollama-ai-provider-v2`.

---

## 5. Steps

Each step has a goal, what to do, what to check before moving on, and what you learn. Work on a branch, in small commits.

**Phases:**

- **Phase One:** Steps 0–3. Built, with results recorded under each step.
- **Phase Two (proposed):** Steps 4–6.
- **Phase Three (proposed):** Steps 7–9.
- **Later:** Steps 10–11.

**Step diagrams.** Each step opens with an overview diagram: its status, its main actions in order, and the check that finishes it. The diagrams are generated from `scripts/plan-diagrams.ts` into `docs/plan/`.

- When a step's status or content changes, edit its entry in that script.
- Then run `node scripts/plan-diagrams.ts` and commit the regenerated SVGs, so the diagrams never contradict the text.

### README demo GIFs

A first-time visitor should *see* each major feature working. Each GIF is recorded from the real system in the step that builds its feature, never mocked up ahead of time. They live in `docs/` and are embedded in a "See it work" section of the README.

| GIF | Shows | Recorded with | Added in |
|---|---|---|---|
| `docs/crash-and-resume.gif` | An edition running; the worker is killed mid-summary and restarted; the edition finishes without redoing finished stories | VHS (terminal) | Step 4 |
| `docs/edition-history.gif` | The edition's event history in the Temporal Web UI, including a broken feed being retried and then recorded as missing | Playwright on `localhost:8233` | Step 4 |
| `docs/approve-edition.gif` | The console's progress bar moving while summaries are written, then "Approve", and the published edition | Playwright on the console | Step 5 |
| `docs/morning-schedule.gif` | The daily schedule, plus a backfill that produces a past date's edition | VHS | Step 6 |
| `docs/safe-deploy.gif` | A code change deployed while an edition waits for approval: the old edition keeps the old layout, the new one gets the new layout | VHS + Playwright | Step 8 |
| `docs/deep-dive.gif` (optional) | The on-demand research agent | Playwright | Step 10 |

**How:**

- **Tooling.** In the first step that records a GIF (Step 4), install ffmpeg and VHS with Homebrew, and add Playwright as a dev dependency.
- **One script.** Write a single `pnpm gifs` script (under `scripts/gifs/`). It runs the VHS tapes (`*.tape` files), then drives Playwright, which takes screenshots stitched by ffmpeg.
- **Deterministic content.** Each GIF uses saved feed fixtures and a fixed date, so re-recording produces the same content.
- **Size.** Keep each GIF under about 1 MB: 800 px wide, 10–15 s, 8–10 fps.
- **Public-repo rules for what's on screen:**
  - No secrets or Cloud account details: don't record the Temporal Cloud UI or any profile/API key output.
  - No personal paths: set VHS's shell prompt to something neutral.
  - Only short summaries and headlines of public news.

Each feature step's checklist includes its GIF. A step isn't done until its GIF is recorded and the README shows it.

### Step 0: Prepare (one sitting)

![Step 0 overview: Prepare the machine](docs/plan/step-00.svg)

**Goal:** a machine where every tool in Section 2 works, and a measured LLM speed.
**Uses:** nvm + Node 24, pnpm 12, Temporal CLI 1.10.1, Ollama + `qwen3.5:9b`, AI SDK 7 + `ollama-ai-provider-v2`. **Needs:** nothing.

**Do:**

1. **Confirm the decisions** in Section 2. The only open choices are #10 (auto-publish or draft on timeout) and the edition time and time zone (default 06:30, America/Toronto).
2. **Install Node 24:** `nvm install 24`. Check that `node -v` prints 24.12 or later.
3. **Fix the Ollama command line.** The Homebrew CLI (0.13.5) is older than the running app (0.40.16). Either run `brew upgrade ollama`, or `brew uninstall ollama` and use the CLI bundled with the app. Afterwards, `ollama --version` should print no mismatch warning.
4. **Pull the model:** `ollama pull qwen3.5:9b` (about 7 GB).
5. **Create the newsroom model variant.** Write a Modelfile (`FROM qwen3.5:9b` plus `PARAMETER num_ctx 16384`) and run `ollama create newsroom-qwen -f Modelfile`. Keep the Modelfile; it moves into the repo in Step 2.
6. **Turn off Ollama's cloud models:** set `OLLAMA_NO_CLOUD=1` for the Ollama app. For the macOS app that means `launchctl setenv`, then restarting the app. A `:cloud` model is already installed, and using it could cost money.
7. **Check your editor uses TypeScript 7.** In VS Code, either the built-in support or the "TypeScript (Native Preview)" extension.
8. **LLM smoke test** in a scratch folder outside the repo, about 30 minutes:
   - Install `ai`, `ollama-ai-provider-v2` and `zod`.
   - Run a script that sends three real headlines and excerpts to `newsroom-qwen` with `Output.object` and the `StorySummary` schema, with thinking turned off (`providerOptions: { ollama: { think: false } }`).
   - Record, for each call: whether the output is valid, whether any thinking text appeared, and how many seconds it took.

**Verify before moving on:**

- [ ] `node -v` prints 24.x, `pnpm -v` prints 12.x, `temporal --version` prints 1.10.1.
- [ ] `ollama --version` prints no warning, and `ollama list` shows `newsroom-qwen`.
- [ ] The smoke test returns schema-valid objects with no thinking text.
  - If structured output fails with `ollama-ai-provider-v2`, repeat the test with the official `@ai-sdk/openai-compatible` pointed at `http://localhost:11434/v1`, and use whichever passes.
- [ ] The measured seconds per story are written down. Step 4 sets the LLM timeouts from this number.

**You learn:** nothing about Temporal yet. This step removes every setup surprise before Temporal starts.

**Step 0 results (run 2026-11-22):**

| Check | Result |
|---|---|
| Node | 24.22.3 installed with nvm. Node 26 is still the system default; the repo pins 24 in Step 2. |
| Ollama CLI | Fixed. The Homebrew formula (0.13.5) was uninstalled, so `ollama` now resolves to the app's own CLI (0.40.16), with no mismatch warning. |
| Model | `qwen3.5:9b` pulled. `newsroom-qwen` created with `num_ctx 16384`. The Modelfile is saved for Step 2. |
| Smoke test, `generateText` + `Output.object` | 3 of 3 real TechCrunch stories schema-valid, no thinking text, 7–12 s each (the first includes model load). |
| Smoke test, `streamText` + `Output.object` | 3 of 3 valid, 66–101 partial objects per story (enough to heartbeat on), 5–7 s each. `await result.output` returns the final object. |
| `ollama-ai-provider-v2` | Kept. Structured output works, and `providerOptions: { ollama: { think: false } }` suppresses thinking. The fallback provider isn't needed. |
| **Still open:** `OLLAMA_NO_CLOUD` | Set with `launchctl setenv`, but the running app refused a scripted quit, so it isn't active yet. Quit Ollama from the menu bar and reopen it. `launchctl setenv` also doesn't survive a reboot, so Step 6 adds it to a LaunchAgent. |

The smoke test also surfaced two findings for later steps:

- **TechCrunch returns 403 to Node's default `fetch`.** Step 3's feed fetcher must send a User-Agent header.
- **One of the three summaries added a claim the excerpt didn't contain.** Step 8's faithfulness self-check is worth building.

### Step 1: Temporal basics with the official sample (1–2 evenings)

![Step 1 overview: Temporal basics](docs/plan/step-01.svg)

**Goal:** see Temporal's core loop with your own eyes, and prove the whole toolchain works together before touching the repo.
**Uses:** Temporal SDK 1.26 (`@temporalio/create`, `@temporalio/testing`, `@temporalio/envconfig`), TS 7, Node 24, Biome, Vitest. **Needs:** Step 0.

**Do:**

1. **Run the reference sample.** In a scratch folder outside the repo, scaffold the official hello-world with `@temporalio/create` (version 1.26). Run its worker and client against your dev server.
   - This sample uses TypeScript 6, ts-node and Mocha. That's fine: it's the reference.
   - Open http://localhost:8233 and read the event history from `WorkflowExecutionStarted` to `WorkflowExecutionCompleted`.
2. **Kill test.** Add a slow activity: 20 seconds, calling `heartbeat()` every second, with a 5-second `heartbeatTimeout`. Then:
   - Start the workflow, and SIGKILL the worker while that activity runs.
   - Restart the worker.
   - Confirm the workflow finishes, and that the history shows the earlier activity was *not* run again.
3. **Determinism lab.** Save the finished history as JSON (download it from the Web UI or with the CLI). Write a replay test, then swap two activity calls in the workflow code and replay again. You should see a non-determinism error. Revert.
4. **Toolchain proof.** Copy the sample and convert it to the Section 2 stack:
   - TypeScript 7 (`tsc --noEmit` must be clean)
   - ESM (`"type": "module"`)
   - Node 24 running `node src/worker.ts` directly
   - Biome
   - one Vitest test using `TestWorkflowEnvironment.createTimeSkipping()`
   - a `local` profile loaded with `@temporalio/envconfig`

   Fix the problems you hit and write them down. They become Step 2's settings.

**Verify before moving on:**

- [ ] The hello-world result prints, and you can explain each event in its history.
- [ ] The kill test passes, and the history proves no completed activity was re-executed.
- [ ] The replay test fails on the reordered code and passes on the original.
- [ ] Toolchain proof: the worker runs under Node 24 type stripping, `tsc` 7 is clean, and the Vitest workflow test passes.
  - If running the worker through Node's type stripping fails, use the fallback: compile with `tsc` to `dist/` and run the JavaScript.
  - If Vitest can't host the Temporal test environment, keep Mocha for workflow tests only.
  - Decide here, before Step 2.

**Step 1 results (run 2026-11-22).** The code lives in `~/Downloads/projects/temporal-playground/`: `hello-world/` is the official sample plus the kill test and replay script, and `toolchain-proof/` is the converted stack.

| Check | Result |
|---|---|
| Official hello-world (TS 6.0.3, ts-node) | Printed `Hello, Temporal!`. 11 history events, from `WorkflowExecutionStarted` to `WorkflowExecutionCompleted`. |
| Kill test | Passed. `fastStep` ran once. `slowStep` restarted as attempt 2 in a new process and resumed from its last heartbeat, at second 4 of 20. The workflow returned `fast done + slow done`. |
| Determinism lab | Replay of the saved history passed. After swapping the two calls it failed with `[TMPRL1100] Nondeterminism error: Activity type of scheduled event 'fastStep' does not match activity type of activity command 'slowStep'`. After reverting it passed again. |
| TS 7.0.2 `tsc --noEmit` | Clean, including Temporal 1.26's own type definitions (no `skipLibCheck`) |
| Node 24 type stripping | `node src/worker.ts` ran the worker, with ESM and `.ts` imports. Temporal's bundler compiled the workflow. The client printed `Hello, TypeScript 7!`. |
| Biome 2.6.8 | Passed after applying its default formatting |
| Vitest 5.1.1 + `createTimeSkipping()` | Passed. A workflow with a 1-day `sleep` finished in about 0.1 s, in a 2.2 s test run. |
| `@temporalio/envconfig` | The `local` profile was written with `temporal config set` and loaded through `TEMPORAL_PROFILE=local` |

No fallback was needed: keep Node type stripping and Vitest. Lessons for later steps:

- **Approve one build, deny one, and expect no esbuild.**
  - `@swc/core`'s build must be approved.
  - pnpm 12 also stops on `protobufjs`, a Temporal dependency. Its postinstall is only a version check, so set it to `false` in `allowBuilds`.
  - Vitest 5 doesn't pull in `esbuild` at all.
- **Resumed work may repeat a few seconds.** Heartbeats are throttled by the SDK: the worker had reached about second 7 when killed, but the last recorded heartbeat was 4.
- **Test heartbeat resume against the real dev server.** The time-skipping test server warns that it doesn't guarantee heartbeat details survive a failed attempt. Use `createLocal()` (pointed at the installed CLI) or the real dev server for those tests.
- **Default the namespace.** `loadClientConnectConfig().namespace` is optional in its types, so use `config.namespace ?? 'default'`.
- **Ignore one warning.** A dependency prints a harmless `fs.F_OK` deprecation warning under Node 24.

**You learn:** the four roles (workflow, activity, worker, client); event history; replay; heartbeats; the TypeScript sandbox rules. In workflows, `Date.now()` and `Math.random()` are deterministic replacements, I/O and Node APIs are forbidden, and `uuid4()` replaces `crypto.randomUUID`.

### Step 2: Replace the JavaScript app with a TypeScript workspace (1–2 evenings)

![Step 2 overview: TypeScript workspace](docs/plan/step-02.svg)

**Goal:** a repo with zero JavaScript, where type checks, lint and tests pass locally and in CI.
**Uses:** pnpm workspace, TS 7, Biome, Vitest, GitHub Actions. **Needs:** Step 1's toolchain decisions, including any fallback you chose.

**Do:**

1. **Preserve the old app.** Tag the 2019 code with `git tag legacy-2019`. Pushing the tag is your call. Create a branch such as `rebuild/typescript`.
2. **Delete the legacy app:** `server.js`, `models/`, `views/`, `public/`, `package-lock.json`, the `.DS_Store` files, and the local `node_modules/`.
3. **Root setup:**
   - **`package.json`:** `"private": true`, `"type": "module"`, `"packageManager": "pnpm@12.18.0"`, `engines.node` `>=24.12 <25`.
   - **`.nvmrc`:** `24`.
   - **`pnpm-workspace.yaml`:** list `apps/*` and `packages/*`. Set `allowBuilds` to `'@swc/core': true` and `protobufjs: false`, as proven in Step 1. Add `esbuild: true` only if a tool later needs it.
   - **`.gitignore`:** `node_modules`, `.data/`, `.next`, `dist`, `.env*`, `*.db`, `.DS_Store`.
4. **`tsconfig.base.json`, for the Node packages:**
   - `module: nodenext`
   - `target: es2025`
   - `strict: true`
   - `types: ["node"]` — required, because TS 7 defaults to `[]`; also install `@types/node@24`
   - `verbatimModuleSyntax`
   - `erasableSyntaxOnly`
   - `allowImportingTsExtensions` with `noEmit`
   - `noUncheckedIndexedAccess`
   - no `baseUrl`

   Each package runs `tsc --noEmit`, and the root runs them all.
5. **Packages:**
   - **`packages/core`:** domain types, zod schemas, the Drizzle schema and database access, and the *contracts*: workflow input and output types, plus the query and update definitions.
   - **`apps/worker`:** workflows, activities, the worker entry point, and scripts (run an edition, create the schedule, the kill test).
   - **`apps/console`:** added in Step 5.

   Workflow files may import only contracts and activity *types*, never `node:*` modules or the database. Enforce this with Biome's `noRestrictedImports` rule on the workflow folder.
6. **Tooling:**
   - `biome.json` at the root.
   - `vitest.config.ts` with one project per package.
   - Pin TypeScript `^7` once, in a pnpm `catalog:` entry in `pnpm-workspace.yaml`, and reference it from every package, so they all type-check with the same version. pnpm's one-day minimum release age may pick 7.0.1 instead of 7.0.2; that's fine.
7. **CI:** add `.github/workflows/ci.yml`. On Node 24, it runs `pnpm install`, then typecheck, lint and test. No secrets.
8. **Rewrite the README:** what the project is for, and how to run it.
9. **Move the Modelfile** from Step 0 into `ops/ollama/Modelfile`.

**Verify before moving on:**

- [ ] `git ls-files '*.js' '*.cjs' '*.mjs' '*.jsx' '*.handlebars'` prints nothing. Config files are TypeScript too: `vitest.config.ts`, `drizzle.config.ts`, and later `next.config.ts`.
- [ ] `tsc --version` prints 7.0.x in every package.
- [ ] `pnpm typecheck && pnpm lint && pnpm test` passes locally, with at least one placeholder test.
- [ ] CI is green on the branch.

**Step 2 results (run 2026-11-22; committed as `28c72ba` and pushed):**

| Check | Result |
|---|---|
| Legacy app | Tagged `legacy-2019`, then removed. The 2019 repo had also **committed its whole `node_modules`** (3,347 files); those are removed too. |
| No JavaScript | `git ls-files` finds 0 `.js`/`.cjs`/`.mjs`/`.jsx`/`.handlebars` files |
| TypeScript | 7.0.2 at the root, in `packages/core` and in `apps/worker`, pinned once through pnpm's `catalog:` |
| `pnpm check` | Exits 0: typecheck, Biome, and Vitest (2 test files, 3 tests, including a real time-skipping workflow test) |
| Worker | The README quick-start runs the `ping` workflow against the local dev server and returns `pong: hello` |
| Workflow import guard | Biome's `noRestrictedImports` fails `node:fs`, `node:crypto`, database and worker imports inside `apps/worker/src/workflows/` |
| CI | Green on `28c72ba` (run 44996640844): install, typecheck, lint and test, on GitHub's Linux runner |

Three adjustments, now in the repo:

- **Biome 2.6 also formats Markdown.** It rewrote every table in this file, so `*.md` is excluded from Biome.
- **Biome's own migration command turned the recommended rules off.** `biome migrate` replaced `"recommended": true` with `"preset": "none"`. It's set to `"preset": "recommended"` by hand, and verified to fire.
- **`packages/core` holds an `editionWorkflowId()` helper.** Step 4 uses it, with a validated `EditionDate` type and the list of edition stages.

**You learn:** TypeScript 7's new defaults, and Node's native TypeScript support. Mostly this step sets up a clean base.

### Step 3: Build the newsroom activities (2–3 evenings)

![Step 3 overview: Newsroom activities](docs/plan/step-03.svg)

**Goal:** every building block as a tested, idempotent Temporal activity. They aren't wired into a workflow yet.
**Uses:** Drizzle + better-sqlite3, feedsmith, built-in `fetch`, AI SDK 7 + Ollama, `@temporalio/activity`, `MockActivityEnvironment`. **Needs:** Step 2.

**Do:**

1. **Sources, version 1** (feeds checked 2026-11-22): OpenAI news, Google DeepMind blog, Google's AI blog, The Verge AI, TechCrunch AI, the Hugging Face blog, and 量子位 (qbitai.com/feed).
   - Anthropic has no feed at `/rss.xml` or `/news/rss.xml`, and 机器之心's `/rss` returns HTML. Leave both out.
   - Add more Chinese sources only after confirming each has a working feed.
   - Hacker News waits until Step 10, because it needs an "is this AI?" check.
2. **Schema** (Drizzle + SQLite at `.data/newsroom.db`, WAL mode):

   | Table | Holds |
   |---|---|
   | `sources` | Feed URL, ETag, Last-Modified |
   | `articles` | One row per article; canonical URL is unique |
   | `stories` + `story_articles` | Which articles each story groups |
   | `summaries` | One row per (story, prompt version) |
   | `editions` | One row per date; status is draft, published or rejected |
   | `llm_calls` | Model, tokens, milliseconds, workflow ID |

   Generate migrations with drizzle-kit.
3. **Activities.** Each takes and returns IDs, and is safe to run twice:

   | Activity | What it does | Errors |
   |---|---|---|
   | `listSources()` | Returns the active sources | — |
   | `fetchFeed({ sourceId })` | Fetches with a 20 s timeout, an explicit `User-Agent` header (TechCrunch returns 403 without one; found in Step 0), and a conditional GET (`If-None-Match` / `If-Modified-Since`). Parses with feedsmith. Normalizes: canonical URL with tracking parameters stripped, trimmed title. Inserts articles, doing nothing on a canonical-URL conflict. | Network, 5xx and 429 errors retry. 404, 410 and parse failures throw non-retryable `FeedNotFound` or `FeedParseError`. |
   | `clusterStories({ editionDate })` | Takes articles first seen in the last 36 hours that aren't in a story yet. Groups them by title similarity (pseudocode below). Caps the list at about 20 stories, ranked by source count and then recency. Writes the stories. | — |
   | `summarizeStory({ storyId, promptVersion })` | As in Section 4.4: idempotent, streaming, heartbeats, an `llm_calls` row | Schema failures retry, up to 3 attempts |
   | `renderEdition({ editionDate, missingSources })` | Writes Markdown + JSON, plus an RSS feed generated with feedsmith, under `.data/editions/`. Status becomes draft. | — |
   | `publishEdition({ editionDate })` | Returns immediately if the edition is already published. Otherwise sets the status to published and copies the files to `.data/published/<date>.md`. That folder is gitignored, so nothing goes public unless you choose to in Step 10. | — |
   | `resolveEditionDate()` | Placeholder that returns today in the edition time zone. Step 6 replaces it with the scheduled time. | — |

   ```ts
   // Title grouping (pseudocode): pure function, unit-tested
   tokens(t) = set of lowercased words in t, minus stopwords and punctuation (for Chinese, character bigrams)
   similar(a, b) = |tokens(a) ∩ tokens(b)| / |tokens(a) ∪ tokens(b)| >= 0.5   // Jaccard; tune on fixtures
   group articles greedily: each article joins the first story with a similar title, within 36 h; otherwise it starts a new story
   ```
4. **Tests:**
   - Unit-test the URL canonicalizer and the title grouping.
   - Run parser tests on saved feed files in `fixtures/`. Download each feed once and trim it to 2–3 items: the repo is public, and feed text belongs to its publishers.
   - Test activities with `MockActivityEnvironment`, which records heartbeats.
   - Use a fake language model for `summarizeStory`. Check whether the AI SDK 7 test utilities provide one; otherwise write a small stub.

**Verify before moving on:**

- [ ] `pnpm test` is green: parsing, grouping, idempotency (running `publishEdition` twice changes nothing), and `summarizeStory` skipping work that already exists.
- [ ] One real `summarizeStory` call against `newsroom-qwen`, run from a test marked manual, writes a summary and an `llm_calls` row.

**Step 3 results (run 2026-11-22; committed as `4ec2ce1`, CI passed):**

| Check | Result |
|---|---|
| `pnpm check` | Exits 0: type check, Biome, and Vitest with 35 tests passed and 1 skipped (the opt-in live test) |
| Parsing | All 7 fixtures parse into 3 items each: 6 RSS and 1 Atom. Atom `{ value }` fields are unwrapped, and Chinese titles stay intact. |
| `fetchFeed` | Each item is stored once, and a second fetch inserts nothing. The ETag is stored and sent back, and a 304 means nothing new. Old items are ignored. 404 throws non-retryable `FeedNotFound`, unparseable content throws `FeedParseError`, and 503 throws an ordinary, retryable error. Other 4xx responses throw non-retryable `FeedRejected`. |
| `clusterStories` | Groups a same-event pair from two sources, ignores week-old articles, and returns the same IDs when rerun |
| `summarizeStory` | Streams a schema-valid summary through a mock model and sends heartbeats (checked with `MockActivityEnvironment`). Writes an `llm_calls` row, and skips the model on a second run. Output that fails the schema throws and is logged as a failed call. |
| `renderEdition` / `publishEdition` | Write Markdown, JSON and RSS. Publishing twice changes nothing, and rendering after publishing is refused. Publishing an edition that was never rendered fails non-retryably. |
| `resolveEditionDate` | Uses the edition time zone: at 03:00 UTC it is still the previous day in Toronto |
| Live run (`NEWSROOM_LIVE=1`) | Passed 4 runs in a row. 7 of 7 feeds were fetched, 20 stories formed, and 2 summaries were written in 4–7 s each, then rendered and published to a temporary folder. |
| Worker | Starts with every activity, and `ping` returns `pong: phase one` |

What the build changed, compared with the plan above:

- **`skipLibCheck` is on.** Drizzle 0.45's own type files don't type-check under TypeScript 7: they reference optional database drivers that aren't installed, and some of their declarations are stricter than TS 7 allows. Your own code is still fully checked.
- **pnpm now allows `esbuild` builds.** It's needed by `drizzle-kit`, the migration generator.
- **Activities come from a factory, `createActivities(deps)`.** Tests replace the database, model, `fetch` and clock through it. The real database is opened only when the caller doesn't supply one, so no test writes to `.data/`.
- **The database code is a separate entry point, `@newsroom/core/db`,** and Biome's workflow guard now also blocks that, `ai`, `ollama-ai-provider-v2` and `feedsmith`.
- **`ctx.info.workflowExecution` can be undefined in SDK 1.26,** because activities can now run outside a workflow.
- **Biome's "unsafe" auto-fix introduced a bug.** `useMathMinMax` rewrote a string comparison of ISO timestamps as `Math.max`. It was reverted, and the line is annotated so the rule leaves it alone.
- **Feeds behave as Section 0.4 describes:** whole archives, a User-Agent requirement, and a flaky Chinese feed.

**You learn:** how to design activities: small, idempotent, with typed errors that decide what retries. This is the Celery task discipline, applied to Temporal.

### Step 4: The daily edition workflow, locally (2 evenings)

![Step 4 overview: Edition workflow](docs/plan/step-04.svg)

**Goal:** a real edition for today, produced by a Temporal workflow that survives a crash.
**Uses:** `@temporalio/workflow`, worker, client and testing packages, `@temporalio/envconfig`. **Needs:** Step 3, and the in-memory dev server still running.

**Do:**

1. **Build the workflow and the worker** from Section 4.4, without the approval part, which comes in Step 5.
   - Set the `llm` timeouts from your Step 0 measurement: start-to-close about 3× per-story time, heartbeat 30 s.
   - Connect with `TEMPORAL_PROFILE=local`, defined in Temporal's profile file `~/Library/Application Support/temporalio/temporal.toml`, which you write with `temporal config set`.
2. **Add a script that starts an edition** for a date, using workflow ID `edition-<date>`. Temporal then refuses a second concurrent run for the same date.
3. **Workflow tests** with time-skipping:
   - **(a)** One feed fails non-retryably → the edition is still published, and that source is listed as missing.
   - **(b)** `summarizeStory` keeps failing for one story → that story is skipped, and the edition is still published.
   - **(c)** Publish runs once.
4. **Save a history as a replay fixture.** Save the first real run's history to `apps/worker/test/histories/` and add a replay test. It runs in CI and needs no server.
5. **Script the kill test** (`pnpm kill-test`):
   1. Start an edition.
   2. Wait until at least 3 summaries are done.
   3. SIGKILL the worker.
   4. Wait 40 s, longer than the heartbeat timeout.
   5. Restart the worker.
   6. Assert, from the database and the history:
      - each completed story has exactly one summary and one successful `llm_calls` row;
      - no `fetchFeed` ran after the restart;
      - the edition is published exactly once.
6. **Add the v1 learning feature: a key-vocabulary list per story** (the Section 7.1 decision).
   - Extend the `StorySummary` schema with `vocabulary`: 3–5 items per story, each with the English term, a short English definition, and a Chinese gloss. Bump `PROMPT_VERSION` when you do — summaries are keyed on (story, prompt version), so existing summaries stay valid and new ones are generated under the new version.
   - `summarizeStory` produces the list in the same structured-output call. No extra activity, no extra model call.
   - `renderEdition` prints the vocabulary under each story, in the Markdown and JSON editions.
   - Tests follow the Step 3 pattern: the mock model returns a vocabulary list, and tests assert the schema accepts it and the renderer prints it.

**Verify before moving on:**

- [ ] Today's edition exists in `.data/published/`, generated by the workflow. The Web UI shows the full history, including one deliberately broken feed and its retries.
- [ ] Workflow tests (a)–(c) and the replay test pass locally and in CI.
- [ ] `pnpm kill-test` passes.
- [ ] A real edition shows 3–5 vocabulary items per story, each with an English definition and a Chinese gloss, and every term actually appears in that story's sources (spot-check two stories by hand).
- [ ] `docs/crash-and-resume.gif` and `docs/edition-history.gif` are recorded with `pnpm gifs` and shown in the README's "See it work" section. This step also installs ffmpeg and VHS and adds Playwright.

**Step 4 results (first real edition run 2026-11-22; in review as PR #15):**

| Check | Result |
|---|---|
| First real edition (2026-11-22) | 20 stories / 20 summaries, `missingSources` empty (`[]`) |
| Edition history | 191 history events over a 10m 21s span; the history is committed as a replay fixture and shown in `docs/edition-history.gif` |
| `llm_calls` timing | Average 30,766 ms/story (min 20,379 / max 40,538) |
| Kill test (`pnpm kill-test`) | **PASSED ×3**; the completeness re-run matched at 20 == 20 == 20 |
| Test suite | 56 passed + 1 skipped; typecheck exits 0; Biome lint exits 0 over 64 files |
| Vocabulary | 3–5 key terms per story, each with an English definition and a Chinese gloss, from the same `summarizeStory` call, printed in the Markdown and JSON editions |
| Markdown escaping (PR #14 nit 11) | Landed in this step: `renderEditionMarkdown` escapes the model-produced fields (headlines, summaries, vocabulary term / definition / gloss) so model text cannot inject Markdown structure; see Section 0.4 |

What the build changed, compared with the plan above:

- **The `summaries.vocabulary` column and migration `0001` are not mentioned in the plan above.** The vocabulary list is stored on the summary row; the schema change and its generated migration were part of the build even though Step 4's text only describes the schema extension on `StorySummary`.
- **The kill test runs on deterministic deps.** The scripted kill test injects deterministic dependencies rather than the live model, so its timing and assertions are reproducible.
- **The sample edition used `qwen3:0.6b`, not `newsroom-qwen`.** The recorded first real edition was produced with the smaller local model, not the Step 0 `newsroom-qwen` model the plan assumes.
- **The edition-history GIF shows a clean run.** `docs/edition-history.gif` records the successful 2026-11-22 edition, not a run with a deliberately broken feed.
- **The kill-test assertions read the DB and the activity log** rather than "the database and the history" as item 5 above words it: the completeness and no-redo checks are made against the database plus the recorded activity log.
- **Playwright is an external prerequisite for `pnpm gifs`, not a devDependency.** Recording the GIFs needs a Playwright Chromium install provided outside the workspace dependencies.

**You learn:** activity options, retries, non-retryable errors, heartbeats, task queues and worker concurrency, fan-out with partial failure, and replay testing. This is the heart of Temporal.

### Step 5: Talk to running workflows: progress, approval, console (2 evenings)

![Step 5 overview: Progress, approval and console](docs/plan/step-05.svg)

**Goal:** you approve today's edition from a web page while the workflow waits.
**Uses:** Temporal Queries and Updates, Next.js 16. **Needs:** Step 4.

**Do:**

1. **Add the interaction pieces** to the workflow, from Section 4.4:
   - `progressQuery`
   - `approveUpdate` and `rejectUpdate`, each with a validator that refuses unless the stage is `awaiting-approval`
   - an approval wait using `condition`, with your timeout rule

   Put the query and update *definitions* in `packages/core` (contracts), so the console can import them.
2. **Create `apps/console`** with create-next-app: TypeScript, App Router, Tailwind. Don't add ESLint; the root Biome config covers it.

   | Page or action | Purpose |
   |---|---|
   | `/` | Today's edition: stage and progress from `progressQuery`, refreshed every few seconds by a small client component |
   | `/editions/[date]` | The draft or published edition, read from SQLite |
   | Server actions | "Run now" (start a workflow), "Approve" and "Reject" (`executeUpdate`) |

   Create the Temporal client once per server process, through `loadClientConnectConfig()`.
3. **Handle the Next.js watch-outs:**
   - Follow Temporal's `nextjs-ecommerce-oneclick` sample for how it creates the Temporal client inside Next.js. If `next build` tries to bundle `better-sqlite3` or `@temporalio/client`, list them in Next's `serverExternalPackages`.
   - If TS 7's default `noUncheckedSideEffectImports` flags `import './globals.css'`, turn that flag off in the console's tsconfig only.
   - Check that the generated tsconfig has no `baseUrl`.
4. **Workflow tests:** approve → published; reject → not published; no decision → the timeout rule applies. Time-skipping makes the 2-hour wait instant.

**Verify before moving on:**

- [ ] You approve a real edition from the console and it's published. A rejected edition isn't.
- [ ] The progress counter moves while summaries run.
- [ ] Approving twice, or approving outside the approval stage, is refused by the validator. The UI shows the error.
- [ ] `pnpm typecheck`, including the console under TS 7, plus lint and tests, pass in CI.
- [ ] `docs/approve-edition.gif` is recorded and in the README.

**Step 5 results (built 2026-11-24; in review as PR #16):**

| Check | Result |
|---|---|
| Real edition, approved from the console | **Published.** 2026-11-24 edition: 20 stories / 20 summaries, approved from the console at `awaiting-approval`; the editions row is `published` and `.data/published/2026-11-24.md` exists. This run is `docs/approve-edition.gif` |
| Real edition, rejected from the console | **Not published.** A separate full 2026-11-24 run (20/20 summaries) was rejected from the console; the workflow result stage is `rejected`, the editions row stayed `draft`, and no `2026-11-24.md` appeared in `.data/published/`. The row staying `draft` was a bug, not the design: Lily's review caught it, and fix round 2 below persists the rejection (status + reason) — the workflow test now pins the row at `rejected` with its reason |
| Real edition, no decision (timeout rule) | **Auto-published.** The 2026-11-23 edition, started with `--require-approval --approval-timeout '45 seconds'`, received no update; its result is `published` with `decision: 'approved'` (20/20 stories) |
| Progress counter | Moved live in the console during all runs (e.g. summarizing 0/20 → 20/20, photographed every 15 s for the GIF); also asserted by the validator workflow test, which reads `progressQuery` mid-summarizing |
| Validator refusals, and the UI showing them | An Approve click during `summarizing` in the real console showed, verbatim: "Cannot approve: edition 2026-11-24 is not awaiting approval (stage: summarizing)". The workflow tests assert the same refusal for approve and reject outside `awaiting-approval`, and that a second approve after a successful one is refused while publish still runs exactly once |
| Workflow tests (new) | 12 approval tests pass: the original 5 (approve → published; reject → not published (publish activity never called); timeout → auto-publishes; validator refusal + progress; double approve), the 5 fix-round tests in the note below, and fix round 2's 2 early-validation tests. Plus the core approval-timeout parser and input-validator tests |
| Step 4 tests (a)–(c) and the replay test | Still pass. The replay test is the 'auto'-default proof: the Step 4 history's input has no `approval` field, and the new workflow issues identical commands for it — unchanged after fix round 2's reject-path activity and top-of-workflow validation, both unreachable for that history |
| Test suite | 86 passed + 1 skipped; typecheck exits 0 including the console under TS 7; Biome lint exits 0 over 83 files (local `createLocal` frame after fix round 2 below; CI is the arbiter for the committed `createTimeSkipping` frame — see the deviation below about local runs) |
| Console build | `next build` exits 0; `/` and `/editions/[date]` are dynamic routes. Since fix round 2 the build is also gated: a step in the CI `check` job and the last step of root `pnpm check` |

What the build changed, compared with the plan above:

- **The rejected run survived an environment restart.** The build VM restarted mid-run (worker and server killed at about 16/20 summaries); on restart the same workflow resumed, finished 20/20 and waited at `awaiting-approval`, where it was rejected. Unplanned, but it is a real durable-execution proof on top of Step 4's scripted kill test.
- **Local workflow-test runs used `createLocal()`, not the committed `createTimeSkipping()`.** The time-skipping test-server download stalls in this VM (the `beforeAll` hook timed out at 120 s — the known Step 4 VM issue). The swap was made only for local runs and reverted before pushing; the committed tests keep `createTimeSkipping()`, and the CI `check` runs on the PR head are the arbiter for that frame. Local full-suite result under the swap: 63 passed + 1 skipped.
- **The real editions used `qwen3:0.6b`, not `newsroom-qwen`** — the only model in this VM, as in Step 4's recorded run. The editions are plumbing proofs, not quality samples.
- **`packages/core/src/db` resolves its paths from the workspace root** (walked up from the working directory; `NEWSROOM_DATA_DIR` overrides) instead of `import.meta.url`. Next.js's bundler treats `new URL(relative, import.meta.url)` as a build-time asset and fails on directories, and `serverExternalPackages` does not exempt symlinked workspace packages under Turbopack — the bundler-safe resolution was the working route. `better-sqlite3` and `@temporalio/client` are in `serverExternalPackages` as planned.
- **The console unwraps update error cause chains.** A validator refusal reaches the client as a generic `Workflow Update failed` whose `cause` is the validator's own error (probed against SDK 1.26); `lib/temporal.ts` returns the deepest cause message, which is what the UI shows.
- **`rejectUpdate` takes a required reason string** (Section 4.4 shows a reason parameter). An optional-argument update definition failed `setHandler` overload inference under TypeScript 7; the reject `setHandler` call also carries explicit type arguments for the same reason (comment in the workflow). The reason is recorded in the progress state.
- **The validators also refuse when a decision is already recorded**, not only in the wrong stage — a double approve is refused deterministically instead of depending on racing the publish activity.
- **The query/update definitions live in a new `packages/core/src/contracts.ts`**, with the shared story read (`getEditionStories`) moving into `@newsroom/core/db` so the renderer and the console read editions the same way. `start-edition` gained `--require-approval` / `--approval-timeout` flags for CLI parity with the console.
- **create-next-app's defaults were adjusted in two places:** its `next.config.ts` enabled `cacheComponents` / `partialPrefetching`, removed here because the console is a local dynamic dashboard on the previous rendering model (`force-dynamic` pages, per the Next 16.4 bundled docs); and its Google-font loading was dropped, so building the console needs no font download. Its generated tsconfig needed `allowImportingTsExtensions` (core sources import with `.ts` extensions) alongside the planned `noUncheckedSideEffectImports` change; it has no `baseUrl`.
- **Verification runs reset the local `.data` state between the reject, timeout and approve runs** (SQLite plus the dev server's own database file), because a completed workflow ID cannot be reused for the same date and clustered stories cannot be re-clustered. Everything reset is gitignored local state.

**Step 5 fix round (2026-11-24, PR #16 review):**

- **Adversarial review verdict: SOUND WITH FINDINGS, 2 nits.** Both nits and the finding below were fixed in this round; nothing else in the shipped workflow behaviour changed — the stage machine, the timeout rule, publish-exactly-once and the `'auto'` default for absent approval input all stay as built.
- **Fix 1 — `getProgress` on a malformed date (commit `69c68c22`).** `parseEditionDate` was called outside any try block in the console's `getProgress`, so a malformed date threw unhandled instead of returning a `ProgressState`. It now parses inside a try/catch and returns `{ kind: 'unreachable', error }`, the shape the edition panel already renders for connection failures. No behaviour change for valid dates.
- **Finding — the shipped workflow accepted malformed update arguments.** Stated plainly: the `defineUpdate` type parameters in `packages/core/src/contracts.ts` are compile-time only, and the shipped validators checked only stage/decision, so at runtime a reject update with a missing reason completed the workflow as rejected with no `rejectionReason`, a reject update with `reason` = 123 stored the number verbatim, and an approve update carrying a bogus extra argument published the edition. Evidence: CI workflow run `45407237049`, which ran a temporary diagnostic probe against the shipped code and logged all three as ACCEPTED.
- **Fix — runtime argument validation in the update validators.** Temporal update validators receive the update's arguments (verified by the fix-round tests in CI), so both cases are guarded in the validators, as pure deterministic argument checks before any state change, in the existing `Cannot <action>: edition …` refusal style: the reject validator refuses unless its reason argument is a string that is non-empty after trimming (`rejection reason must be a non-empty string` — this guards the missing, wrong-type and blank cases), and the approve validator refuses if it receives any argument at all (`approve takes no arguments` — this guards the bogus-extra-argument case). No handler-level guard was needed: the validators demonstrably see the arguments for every malformed case, so no case is guarded in a handler. A refused malformed update leaves the edition in `awaiting-approval` with no decision, and a later well-formed approve or reject works normally.
- **The temporary probe was removed** (commit `f49ec67c`): `apps/worker/test/probe-malformed.test.ts`, the always-passing diagnostic added in `200519a3` to gather the CI evidence above, is deleted and does not ship. The validator fix is commit `54a1d6c5`; the tests below are commit `bc843599`.
- **Tests added: 5** (in `apps/worker/test/approval-workflow.test.ts`, commit `bc843599`), pinning the transition table: approve-after-reject (refused; decision stays `rejected`, publish calls stay 0); reject-after-approve (refused; decision stays `approved`, publish calls stay 1); approve-after-timeout (refused; publish calls stay 1); reject-after-timeout (refused; publish calls stay 1); and malformed arguments (reject with a missing, numeric or blank reason and approve with a bogus extra argument are all refused, each leaving stage `awaiting-approval` and decision undefined, after which a well-formed approve still publishes exactly once). Suite tally after the fix round: **68 passed + 1 skipped** (63 + the 5 added); typecheck exits 0; Biome lint exits 0 over 79 files (the probe removal returns the count to 79). CI `check` ×2 passed on the fix head `bc843599` (runs `45408444713` and `45408454920`). Local workflow-test runs in this VM still stall in the `createTimeSkipping()` hook (120 s timeout, the approval file's 10 tests skipped locally in the fix-round attempt) — CI is the arbiter for that frame, as recorded in the deviation above.

**Step 5 fix round 2 (2026-11-24, PR #16 — Lily's review, CHANGES_REQUESTED: 3 should-fix + 1 nit):**

The owner's direction for this round was the best fix, not the minimal one; where a minimal-vs-best choice appeared, the best option was taken and is named below.

- **Finding 1 — rejections were never persisted.** The reject path returned from the workflow with no activity call: `editions.status` `'rejected'` existed in the schema but nothing wrote it, so a rejected edition showed as `'draft'` forever (the results table above recorded exactly that) and the reason lived only in the Temporal result. **Fix, complete version:** the reason's proper home is the editions row itself, so migration `0002` (drizzle-kit, the same single-`ALTER` style as `0001`) adds a nullable `editions.rejectionReason`, and a new `markEditionRejected` activity — called on the workflow's reject path — writes status `'rejected'` with the reason. The activity follows `publishEdition`'s discipline: a missing row fails non-retryably (`EditionNotRendered`), a published edition can never flip (`EditionAlreadyPublished`), and it is idempotent per decision (same reason = no-op; a later rejection's reason supersedes). Two integrity guards came with it, because a status write alone would have left the same class of hole: `renderEdition` no longer resurrects a rejected edition to `'draft'` when a date is re-run (the rejection survives the render; the new run's own decision supersedes it), and `publishEdition` clears the reason when a later run publishes. **Console, fully:** a shared `EditionStatusBadge` (published green, rejected red, draft amber) now renders the status on the reader page and in Recent editions; the reader page shows a rejected edition with a red callout — rejected, not published, and the stored reason — and Recent editions shows the reason beside a rejected row. **Tests added: 11** — 5 activity tests pinning the state machine (draft → rejected + reason; idempotency and supersession; both non-retryable failures; render-preserves / publish-clears), the workflow reject test now pinning the row at `rejected` with reason `'not today'` (it previously pinned `'draft'` — the bug itself), an approve-after-reject assertion that the persisted rejection survives the refused approve, and 4 console read-model tests (`getEditionRow`, `listEditionRows`, `getEditionView` return the rejection and reason; a draft stays draft with no reason). Replay safety: the new activity call is reachable only with `approval: 'required'` plus a reject update, so the Step 4 history issues no new commands — the replay test passes and its fixture is byte-identical.
- **Finding 2 — `next build` was covered by neither CI nor `pnpm check`.** The CI `check` job ran install/typecheck/lint/test and root `check` was typecheck+lint+test, so a broken console build could pass every gate. **Fix:** a `pnpm --filter @newsroom/console build` step in the CI job, and the same build appended to root `pnpm check` — it composes cleanly (no server, no network: the console dropped Google Fonts in Step 5), so local and CI run the identical gate rather than two divergent ones. Verified at the new head: `next build` exits 0, `/` and `/editions/[date]` dynamic as before.
- **Finding 3 — approval inputs were validated late or never.** (a) An unrecognized `approval` value silently behaved as `'auto'` (the `(input.approval ?? 'auto') === 'required'` test is false for every other string). (b) An invalid `approvalTimeout` surfaced only when the approval wait was reached — after the whole edition had rendered. (c) `start-edition` never validated its `--approval-timeout` at all, and a dangling flag silently fell back to the default. **Fix:** one pure validator, `validateDailyEditionInput` in `@newsroom/core` — a present `approval` must be `'required'` or `'auto'`; a present `approvalTimeout` must be a string `parseApprovalTimeoutMs` accepts; absent fields stay valid, which is what keeps Step 4 histories replayable. The workflow calls it as its first statement, before any handler registration or await; `start-edition` runs the same validation at parse time and exits 1 with the error before connecting or starting anything, and a value-less `--approval-timeout` now fails fast too. **One defect found by this round's own tests:** the first version let the validator's plain error escape the workflow — a workflow *task* failure, which Temporal retries indefinitely, so the bogus-mode run wedged (60 s test timeout) instead of failing, and its leaked workers poisoned two later tests in the file. The workflow now rethrows the refusal as a non-retryable `ApplicationFailure` (type `InvalidDailyEditionInput`), ending the run as failed with the message visible to the client; the core validator and the CLI keep the plain-error shape, which is correct outside a workflow. **Tests added: 9** — 4 core validator tests (absent fields valid; both modes pass; bogus/numeric approval refused; invalid/numeric timeout refused), 2 workflow tests (bogus mode refused with zero activity calls and no editions row; bogus timeout fails with nothing rendered), and 3 CLI tests spawning the real `start-edition` script (bad timeout, zero timeout, missing value — all exit 1 before `Started`). Absent approval still works: the Step 4 workflow tests (a)–(c) pass only `{ editionDate }`, and the replay test passes on the unchanged fixture.
- **Nit — the panel offered clicks that were guaranteed refusals.** Approve/Reject were enabled for any running workflow; outside `awaiting-approval` the validator refuses them. **Fix:** both buttons stay disabled until the stage is `awaiting-approval`, with a hint under the buttons naming the current stage and why ("Approve and Reject unlock at `awaiting-approval` — the edition is {stage} right now, and the workflow would refuse an update").
- **Tallies at the fix-round head:** suite **86 passed + 1 skipped** (68 + 18 new: 5 activity, 4 console, 4 core validator, 2 workflow, 3 CLI); typecheck exits 0 including the console; Biome lint exits 0 over **83 files** (79 + the migration snapshot, the status-badge component and 2 new test files); `next build` exits 0. **Frames, stated plainly:** the local tally was run in this VM under the `createLocal()` swap (the committed `createTimeSkipping()` stalls here — no Java, the known Step 4 VM issue); the swap was reverted before pushing, the replay fixture is byte-identical, and CI's `check` runs on the pushed head are the arbiter for the committed frame. The real editions behind Step 5 remain plumbing proofs on Ollama `qwen3:0.6b`, as recorded above.

**You learn:** the difference between Queries, Signals and Updates; update validators; durable waiting with `condition`; and the client-side APIs.

### Step 6: Run it every morning, unattended and locally (1 evening, then 2 mornings)

![Step 6 overview: Daily schedule](docs/plan/step-06.svg)

**Goal:** editions appear by themselves, even if the Mac was asleep at 06:30.
**Uses:** Temporal Schedules, the dev server with `--db-filename`, macOS launchd. **Needs:** Step 5.

**Do:**

1. **Persistent dev server.** First stop the in-memory dev server you started on 2026-11-22, because it holds ports 7233 and 8233. Then run the dev server with `--db-filename` pointing at the repo's `.data/temporal.db`. Don't use `brew services start temporal`: it runs in memory and forgets schedules on restart.
2. **LaunchAgents.** Add two templates under `ops/launchd/`:
   - one for the dev server;
   - one for the worker, using the *absolute* path to nvm's Node 24 binary and `TEMPORAL_PROFILE=local`;
   - a small one that runs `launchctl setenv OLLAMA_NO_CLOUD 1` at login, because the setting from Step 0 doesn't survive a reboot.

   Both use `KeepAlive` and log to `.data/logs/`. Load them with `launchctl`. The Ollama app already starts at login.
3. **A script that creates or updates the schedule** (`pnpm schedule:upsert`):

   ```ts
   client.schedule.create({
     scheduleId: 'daily-edition',
     spec: { calendars: [{ hour: 6, minute: 30 }], timezone: 'America/Toronto' },
     action: { type: 'startWorkflow', workflowType: dailyEditionWorkflow, taskQueue: 'newsroom',
               args: [{ approval: 'required', approvalTimeout: '2 hours' }] },
     policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: '12 hours' },
   });
   ```

   A catch-up window of 12 hours means a 06:30 run missed while the Mac slept fires once it wakes, within 12 hours.
4. **Make `resolveEditionDate` use the scheduled time.** Read it from the schedule's `TemporalScheduledStartTime` search attribute, which the workflow can see, and pass it to the activity. Don't use "now". **(Verify in Step 6: check the attribute name and how the TypeScript SDK exposes it.)** Manual runs keep passing `editionDate` explicitly.
5. **Backfill one past date** through the schedule's backfill feature.

**Verify before moving on:**

- [ ] On two mornings, editions are created without you doing anything (on time, or after the Mac woke).
- [x] The backfilled run produced the *past* date's edition, not today's.
- [ ] After a reboot, the server and worker come back, and the schedule still exists.
- [x] `docs/morning-schedule.gif` is recorded and in the README.

**Step 6 results (built 2026-11-24; in review as PR #17):**

| Check | Result |
|---|---|
| Schedule upsert is idempotent | **Created, then updated.** Against the persistent dev server, `pnpm schedule:upsert` printed `created` on the first run and `updated` on the second — re-running is never an error. `temporal schedule describe` confirms the shipped spec: calendar 06:30, `TimeZoneName America/Toronto`, `OverlapPolicy Skip`, `CatchupWindow 12h 0m 0s`, action args `{"approval":"auto"}` |
| The schedule fires the edition workflow by itself | **Proven on a shortened cadence (disclosed).** A throwaway test schedule with the same action on a 1-minute interval fired workflow `step6-cadence-test-workflow-2026-11-24T15:35:00Z`, which completed `published` with `editionDate 2026-11-24` and 20/20 stories; the test schedule was deleted afterwards. The shipped schedule stays daily at 06:30 |
| Backfill produces the *past* date's edition | **Proven twice.** Backfilling the 2026-11-20 06:30 slot on 2026-11-24 produced run `01a20e29-e1b1-7a8b-af53-5a72ab2b68bb`: COMPLETED, result `editionDate 2026-11-20`, 20/20 stories, `.data/published/2026-11-20.md` written. Its execution carries the server-set search attributes `TemporalScheduledById "daily-edition"` and `TemporalScheduledStartTime "2026-11-20T11:30:00Z"`. The GIF run backfilled 2026-11-19 the same way (run `01a20e3b-cbaa-7749-af36-0800bc2a8533`, 20/20, 188 history events) |
| Persistence across a server restart | **Proven.** The dev server was killed (SIGTERM) and restarted with the same `--db-filename .data/temporal.db`: `daily-edition` still exists (next run the next 06:30) and the backfilled workflow's completed history and result are still readable |
| `resolveEditionDate` precedence | **Unit- and workflow-tested.** Core tests cover explicit-wins, scheduled-slot conversion (including a slot just after midnight UTC landing on the previous Toronto day, and the spring-forward morning), the today-in-Toronto fallback, and an unparseable attribute falling back instead of failing. An activity test and two workflow tests pin the same behaviour through the workflow |
| Test suite | 106 passed + 1 skipped at the Lily-review fix-round head below (local `createLocal` frame; CI is the arbiter for the committed frame). The count recounts the merged tree: 81 at the original Step 6 head, 99 after merging the PR #16 Lily fix round in (86 on the Step 5 side + Step 6's 13), +7 new in the fix round below (1 core, 6 console). Typecheck exits 0; Biome lint exits 0 over 89 files |
| LaunchAgent templates | Three plists in `ops/launchd/` (server with `--db-filename`, worker via the absolute nvm Node 24 path with `TEMPORAL_PROFILE=local`, and the one-shot `launchctl setenv OLLAMA_NO_CLOUD 1` that closes Step 0's still-open item), all validated by parsing with Python `plistlib` (the build machine is Linux; `plutil` is macOS-only). **Install is a pending owner action on the Mac** — see the deviations |
| GIF | `docs/morning-schedule.gif` recorded with VHS from the real run above (schedule describe → the 2026-11-19 backfill → the published past-date edition) and embedded in the README |

What the build changed, compared with the plan above:

- **The schedule's action passes `approval: 'auto'`, not the sketch's `'required'` with a 2-hour timeout.** Both end at auto-publish, but an unattended morning run should be published when the morning starts, not two hours later; `'auto'` is also the Step 5 input default. The console remains the place for approval-required manual runs.
- **The search-attribute question in Section 6 is answered.** The attribute is `TemporalScheduledStartTime` (Datetime), set by the server on schedule-started workflows alongside `TemporalScheduledById`. In the TypeScript SDK the workflow reads it as `workflowInfo().searchAttributes['TemporalScheduledStartTime']`, whose values decode to `Date[]`. The workflow passes the first value to the `resolveEditionDate` activity as an ISO string; the precedence logic itself is a pure function in `packages/core` (`resolveEditionDate`), so it is unit-tested without a server.
- **The dating workflow tests run on `createLocal()`, not `createTimeSkipping()` — a test-server limitation, found in CI.** The first Step 6 head failed one CI test (run `45431616447`): the Java time-skipping test server does not define `TemporalScheduledStartTime` and offers no way to register it (the testing package's `searchAttributes` registration exists only for the dev-server config), so starting a workflow with the attribute there is rejected as `INVALID_ARGUMENT`. Only a real server defines the attribute, so `apps/worker/test/scheduled-edition.test.ts` uses `TestWorkflowEnvironment.createLocal()` — the Step 1 lesson — with the reason recorded in the file. Every other workflow test file keeps `createTimeSkipping()`. Production behaviour is unaffected: on a real server the Schedule machinery sets the attribute itself, as the two backfills above show.
- **The real editions used `qwen3:0.6b`, not `newsroom-qwen`** — the only model in the build VM, as in Steps 4 and 5. The editions are plumbing proofs, not quality samples.
- **The build VM needed tooling installs the Mac setup doesn't mention.** The Temporal CLI was absent and was installed via the official `temporal.download/cli.sh` script to `~/.temporalio/bin` (it resolved to the plan-pinned 1.10.1, Server 1.32.2); VHS 0.12.1 and ttyd 1.7.7 were installed to `~/.local/bin` for the GIF; Ollama was not running in this VM (no systemd unit is present) and was started manually with `ollama serve` from `~/.local/bin/ollama`; only `qwen3:0.6b` exists locally, so all verification editions used it (plumbing proofs).
- **The GIF recording lost the tail frames of an earlier take when `/tmp` (tmpfs) filled during VHS recording.** The shipped `docs/morning-schedule.gif` is complete where it matters (schedule describe → backfill → the 2026-11-19 edition listed and opened; 291 frames, 171 KB).
- **Console caveat for schedule-started runs (noted, not changed in Step 6).** The console's live progress/approve/reject look workflows up by the manual `edition-<date>` workflow ID; schedule-started runs carry server-generated schedule-prefixed IDs, so their live progress is not shown in the progress panel — their editions do appear through the SQLite-backed edition list and the `/editions/[date]` pages once rendered. Approval is moot for `'auto'` runs.
- **Verification reset local state in two places** (all gitignored): the whole `.data/` was reset before the first upsert so workflow IDs and clustering started clean, and before the GIF recording only the app database and editions were reset (Temporal's own database file was kept), so the GIF's backfill clusters a full 20-story edition instead of the leftovers of the earlier proofs.
- **Still open, by design:** the Verify checklist's first item — two mornings of editions with nobody touching the Mac — cannot be checked in the build VM. It needs the LaunchAgents installed on the owner's Mac (README, "Run it every morning") and two real mornings; it stays an unchecked, pending-owner item rather than a claimed pass. The reboot row of the checklist is covered locally only in its server form (kill/restart on the same database file, above); the at-login form is the same LaunchAgent install.

**Step 6 fix round (2026-11-24, PR #17 review):**

- **Adversarial review verdict: SOUND WITH FINDINGS, no blockers, no code findings.** Its one should-fix was records-only: the Step 6 deviation list above was incomplete. The three bullets added in this round — the build VM's tooling installs, the GIF take lost when `/tmp` filled, and the console caveat for schedule-started runs (previously recorded only in PR #17's body) — close it, and the Verify checklist above now ticks only the boxes the results table proves (backfill, GIF), leaving the two-mornings and reboot items unchecked as pending owner actions. No code changed in this round.

**Step 6 fix round 2 (2026-11-24, PR #17 — Lily's review, COMMENT with 1 requested change):**

- **Lily's finding (the console caveat above, as a defect):** schedule-started runs carry server-generated schedule-prefixed workflow IDs, while the console looked a date up only by the manual `edition-<date>` ID — so for a scheduled date the panel reported `not-running` all day and kept offering **Run now**: during the scheduled run ("No edition for this date yet") and after it published ("Stored edition status: published", Run now still visible). Clicking started a second full `edition-<date>` run for a date already produced or being produced. The reverse was unguarded too (the schedule can fire during a manual run; overlap SKIP sees only schedule-started runs), and the documented invariant on `editionWorkflowId` — "one workflow ID per date, so Temporal refuses a second concurrent run" — was false for scheduled runs. The published artifact was never at risk (`renderEdition`/`publishEdition` no-op once the row says `published`); the harm was wasted work plus a misleading console. **This round resolves the caveat bullet above.**
- **Stack hygiene first:** the PR #16 Lily fix round had moved `step-5-console-approval` to `364f4fa` (8 commits past this branch's base `04b9c0f4`, counted on the remote history); it is merged into this branch (hand-resolved conflicts: the workflow import block keeps both sides; this file keeps both steps' records). Merged-tree baseline, recounted by running it: **99 passed + 1 skipped**, typecheck 0, Biome 87 files (local `createLocal` frame).
- **Design chosen — console resolution across both ID spaces, with the trap closed at both layers.** `findEditionRun` (console `lib/temporal.ts`) resolves a date's run: the manual `edition-<date>` handle first; otherwise the visibility index — `TemporalScheduledById = 'daily-edition'` and the run whose `TemporalScheduledStartTime` falls on the date in the edition time zone (the same slot rule the workflow dates by, so catch-up and backfill runs resolve to their slot's date). A running scheduled run beats a finished one; among finished, the latest start wins. `getProgress`, `approveEdition` and `rejectEdition` all act on the resolved run, `ProgressState` records its `source` (`manual`/`scheduled`), and the panel labels scheduled runs "started by the daily schedule". The trap is closed by construction: the panel offers Run now only when `canRunNow` holds (no run of either origin, no stored edition row — the predicate lives in the new pure `lib/progress.ts` so the client panel can import it as a value), and `startEdition` re-checks server-side and refuses, naming the existing run or row, so stale pages and races cannot start a duplicate either. `DAILY_EDITION_SCHEDULE_ID` moved to `@newsroom/core` as the single source for worker and console, alongside the new `SCHEDULED_BY_ID_ATTRIBUTE`; `editionWorkflowId`'s comment now states the post-fix reality.
- **Alternatives considered and rejected, on the merits (owner direction: best fix, not smallest):** *(a) Give the schedule action a deterministic per-date workflow ID* — impossible: the action's `workflowId` option is a single static string (SDK 1.26 types, checked), with no per-slot templating, so it cannot produce `edition-<date>` for each day. *(b) Gate the panel on the SQLite row alone* — insufficient as the mechanism: the row is written by `renderEdition`, near the end of a ~10-minute run, so most of the run stays invisible, live progress and approve/reject still have no workflow to act on, and a crashed-before-render run leaves no trace; the row is kept as a backstop signal (in `canRunNow` and in `startEdition`'s refusal), not the source of truth. *(c) A workflow-level claim/mutex for the reverse direction* — not built: a sound claim needs a schema migration (or a singleton guard workflow) plus a leak/heartbeat story for crashed runs, which is a Step-7-scale design bolted onto a review fix; the reverse direction is instead bounded and reasoned about below.
- **The reverse direction (schedule fires while a manual run is in progress), reasoned explicitly:** overlap SKIP still cannot see manual runs, so a second execution for the date can start. Its blast radius is bounded by construction, and was observed live in this round's verification (below): `clusterStories` is shared-safe (an article belongs to at most one story, so both runs summarize the same story set), `summarizeStory` is idempotent per (story, prompt version), and render/publish are at-most-once per date — the second run re-does no durable work beyond activity retries and cannot corrupt or double-publish the edition. Both runs are now visible through the same resolution, so the console never lies about it. The residual is bounded wasted compute in a rare overlap window; a claim table is the recorded future option if that window ever matters.
- **Verification, by execution** (persistent dev server + worker + built console, all in the build VM; editions on `qwen3:0.6b`, plumbing proofs as before): a test schedule with the production ID `daily-edition` on a disclosed 1-minute cadence fired `daily-edition-workflow-2026-11-24T21:48:00Z` for 2026-11-24. *While it ran:* the console's `getProgress` returned `{kind: 'running', source: 'scheduled'}` with the run's real progress (summarizing 3/20 → 11/20 → 17/20 across polls); the home page showed stage `summarizing` and "This run was started by the daily schedule", with no "No edition for this date yet" and no Run now; `startEdition` for the date refused, naming the scheduled run and its `running` status. *After it published* (20/20): `getProgress` returned `{kind: 'finished', source: 'scheduled', stage: 'published'}`; the page showed `published` with the schedule label and still no Run now; `startEdition` refused again, naming the completed scheduled run. (The 1-minute cadence fired once more before deletion — the second run completed in under a minute over the same 20 stories and the single published artifact stood, the reverse-direction bound above; the test schedule was then deleted.) *Manual direction:* on the untouched date the page offered Run now; `startEdition('2026-11-25')` started `edition-2026-11-25` as before, its progress resolved as `source: 'manual'` through `awaiting-approval` (20/20), and `approveEdition` published it (`decision: 'approved'`; both dates' files exist under `.data/published/`).
- **Tallies at the fix-round head:** suite **106 passed + 1 skipped** (99 merged baseline + 7 new: 1 core pinning `TemporalScheduledById`/the schedule ID, 6 console pinning the `canRunNow` truth table); typecheck exits 0; Biome lint exits 0 over **89 files**; `next build` exits 0. **Frames, stated plainly:** local tallies ran in this VM under the `createLocal()` swap (no Java — the known VM limit), reverted before pushing so the committed tree keeps `createTimeSkipping()`; CI's `check` runs on the pushed head are the arbiter for the committed frame.

**You learn:** Schedules (overlap, catch-up, backfill); that server availability and worker availability are different things; persistence.

### Step 7: Move to Temporal Cloud (Cloud day 0 of 90)

![Step 7 overview: Move to Temporal Cloud](docs/plan/step-07.svg)

**Goal:** the same newsroom running against a real Temporal Cloud namespace, with a fixed end date.
**Uses:** Temporal Cloud (Developer plan), the Cloud UI and `temporal config set` (the pinned CLI 1.10.1 has no `cloud` command group — see the Step 7 prep note below), a `cloud` profile in `@temporalio/envconfig`. **Needs:** Step 6.

**Before you start:**

- Step 6 has run unattended for at least two mornings. The 90-day credit clock starts when you sign up.
- The owner has explicitly approved signing up, because it puts a card on file (Section 6, rule 4).

**Step 7 prep (2026-11-24, in the Step 7 prep pull request stacked on PR #17):** Step 7 itself is **not started**: no account was created, no cloud contact was made, the 90-day clock has not started, and the timing gate above is still unmet (the LaunchAgent install and the two-mornings check are pending owner actions). Pre-built, because each piece is fully specified by this plan and the SDK and is verifiable locally without an account: (1) profile-resolution tests (`apps/worker/test/profile.test.ts`, 5 tests) pinning the `local` and `cloud` connect-config shapes, `TEMPORAL_PROFILE` selection, and the `TEMPORAL_ADDRESS` / `TEMPORAL_NAMESPACE` / `TEMPORAL_API_KEY` overrides — every production call site already connects through `loadClientConnectConfig()` (the Step 4 kill-test harness scripts in `apps/worker/scripts/` connect directly to their local test server by design), so the cutover needs no code change, and local-profile behaviour is pinned unchanged; (2) a signup-day runbook (`docs/step-7-cloud-signup.md`) with the ordered owner actions, whose `temporal config set` commands were rehearsed locally against a throwaway config file and resolved through the repo's own SDK path (a profile named `cloud` pointed at the local dev server also completed a real client connection; that proves profile selection and connection shape only, not TLS or API-key auth). One correction the prep surfaced: the pinned Temporal CLI 1.10.1 has **no `cloud` command group**, so no CLI alternative exists in that version — item 4 below creates the key in the Cloud UI. Everything else in this step awaits the account: the namespace, the API key, the real `cloud` profile on the owner's Mac, the cutover, and the billing checks.

**Do, on day 0:**

1. **Sign up** at temporal.io. The self-serve Developer plan has no base fee and comes with a $150 credit that expires after 90 days. A credit card is required, and it isn't charged in the first 90 days while credit remains.
2. **Set calendar reminders straight away** for days 60, 75, 80, 85 and 90.
3. **Create a namespace** called `newsroom` in the nearest region.
   - Make sure it allows **API-key authentication**, which is a namespace setting.
   - Set its retention to 7 days, which keeps stored history small.
   - Leave deletion protection off.
4. **Create an API key** in the Cloud UI (profile → API keys → create). The pinned Temporal CLI 1.10.1 has no `cloud` command group, so there is no CLI alternative in that version.
   - Set its expiry to fall on or before day 85, so it stops working on its own before the credit ends.
   - Save it immediately: it's shown only once.
5. **Add a `cloud` profile** with `temporal config set`. It needs:
   - the namespace endpoint `newsroom.<account-id>.tmprl.cloud:7233`
   - the namespace ID `newsroom.<account-id>`
   - the API key
   - TLS, as described in the environment-configuration docs

   The profile file is outside the repo. Never put the key in the repo; it's public.
6. **Cut over:**
   1. Pause the local schedule.
   2. Let any edition in flight finish.
   3. Set `TEMPORAL_PROFILE=cloud` for the worker LaunchAgent and the console.
   4. Run `pnpm schedule:upsert` against Cloud.
   5. Run one manual edition.

**Verify before moving on:**

- [ ] Three editions are produced through Cloud, and visible in the Cloud UI.
- [ ] Billing → Usage shows a cost per namespace. The amount is cents, taken from the credit (check Billing → Credits). Write down how many Actions one edition uses; that's your real cost model.
- [ ] The local schedule is paused, so editions aren't produced twice.

**Cloud guardrails (weekly):**

- Check Usage.
- Never create schedules more frequent than daily.
- No load testing.
- Delete scratch namespaces.
- Keep retention short.

Temporal Cloud has no budget alerts in the docs checked, so these checks are your alarm.

**You learn:** namespaces, API-key authentication, the Cloud UI and usage. In Cloud, every activity, timer, signal, query and heartbeat is a billed "Action", which teaches you to design for fewer of them.

### Step 8: Change code safely on a live system (during the Cloud window, 1–2 evenings)

![Step 8 overview: Safe code changes](docs/plan/step-08.svg)

**Goal:** deploy changes without breaking editions that are in flight.
**Uses:** `patched` / `deprecatePatch`, replay tests, child workflows. **Needs:** Step 7. It works the same on the local dev server if you skip Cloud.

**Do:**

1. **Non-determinism on purpose.** Start a manual edition with `approval: 'required'`, and while it waits, deploy a worker with two activity calls swapped. See `WorkflowTaskFailed` (non-determinism) in the Cloud UI. Roll back and watch it recover. Use a manual run, not the scheduled one.
2. **Patching.** Change the edition's Markdown layout inside `patched('render-v2')`.
   - Prove that an edition started *before* the deploy, still waiting for approval, renders the old way, and the next edition renders the new way.
   - Add both histories to the replay fixtures.
   - Once no old-version run remains, switch to `deprecatePatch('render-v2')`, and later remove it.
3. **Child workflow.** Move per-story work into a `storyWorkflow` child: summarize, then a self-check that the summary mentions only facts in the excerpts. Give it workflow ID `story-<id>`. The parent waits for its children. Read their separate histories, and choose a parent-close policy.
4. **Read, don't build:** Temporal's Worker Versioning (Worker Deployments; Pinned or Auto-Upgrade). Temporal recommends it wherever you run versioned deployments, but setting it up is out of scope here.

**Verify before moving on:**

- [ ] Replay tests pass for histories from both before and after the patch.
- [ ] Editions keep publishing daily through all of these changes.
- [ ] You can explain why patching exists, using the failure from item 1.
- [ ] `docs/safe-deploy.gif` is recorded and in the README. Record it on the local dev server, not on Cloud, so no account details appear on screen.

**You learn:** the deepest Temporal lesson. Replay is the source of every rule, and versioning is how you change code without breaking replay.

### Step 9: Leave Cloud by day 80, shut down, or stay (staying needs approval)

![Step 9 overview: Leave Cloud or stay](docs/plan/step-09.svg)

**Goal:** a deliberate choice before the credit runs out, with no surprise charges.

- **Option A or B (below)** keeps the project at $0.
- **Option C, staying on Cloud,** is allowed only if the owner approves the monthly cost measured in Step 7 (Section 7.2).
**Uses:** Temporal Cloud's Billing Center, `temporal cloud namespace delete`, the local setup from Step 6. **Needs:** Step 7. **Deadline:** Cloud day 80.

**Day 60, decide:**

- **Option A (recommended):** move the newsroom back to the local dev server, permanently.
- **Option B:** shut the project down.

**Option A, days 75–80, in order:**

1. Pause the Cloud schedule. Let the last edition finish, or terminate it: a namespace can only be deleted once every workflow is closed.
2. Set the Cloud namespace's retention to **1 day**. Closed histories stay in storage until retention expires, even after the namespace is deleted.
3. Switch the worker and console back to `TEMPORAL_PROFILE=local`. Unpause the local schedule (or run `pnpm schedule:upsert`), and run one manual edition locally.
4. The next day, delete the namespace: in the UI, Edit → Delete Namespace and type `DELETE`, or run `temporal cloud namespace delete`.
5. Check Billing → Usage (no new usage) and Billing → Credits (credit remaining, nothing owed).
6. Delete the account: Billing → Plan → "Delete Account". The docs say: "Permanently deleted accounts will immediately cease billing and be scheduled for full deletion within 72 hours."
7. Open a ticket at support.temporal.io asking for written confirmation that the account is closed and nothing more will be charged. In January 2026, a user on Temporal's forum reported charges continuing after deleting their account, so get it in writing.
8. Remove the `cloud` profile and its API key from Temporal's profile file.
9. After day 90, check your card statement.

**Option B:** do items 1, 2, 4–9 above. Then unload the LaunchAgents and add a README note that the project is archived.

**Option C, stay on Cloud (paid, needs approval):** keep the namespace on the Developer plan after the credit ends.

- Before day 80, show the owner the measured cost per month from Billing → Usage.
- If approved, record the decision in Section 7.3 and keep the weekly usage check.
- If not approved, do Option A.

**Not options, and why:**

- **Opening a new Cloud account to get fresh credits.** The terms page couldn't be checked, trials typically forbid it, and nothing carries over.
- **Self-hosting on Oracle Cloud's Always Free tier.**
  - Its Ampere allowance is now 2 OCPUs and 12 GB of RAM.
  - Oracle may reclaim instances whose CPU, network and memory use all stay under 20% for 7 days, and a once-a-day worker looks exactly like that.
  - Your local LLM wouldn't be there.
  - It needs another account.

**Verify:**

- [ ] The Cloud account is deleted at least 10 days before the credit expires.
- [ ] Temporal support has confirmed the closure in writing.
- [ ] Option A: local editions are running daily again. Option B: everything is stopped cleanly.

**You learn:** a real cutover between Temporal clusters. Schedules are recreated by script, in-flight work is drained, and nothing important lived only in Temporal's history, because content is in SQLite.

### Step 10: Stretch goals (optional, any order, all $0)

![Step 10 overview: Stretch goals](docs/plan/step-10.svg)

- **On-demand "deep dive" agent.** A console button starts a `deepDiveWorkflow` built with Temporal's AI SDK plugin (`@temporalio/vercel-ai-sdk` 2.0, generally available). The model's calls automatically become activities, and its tools (fetch the article page, find related stories in SQLite) are activities too. Stream progress back with Queries or Updates. Teaches the durable-agent pattern Temporal is pushing in 2026.
- **Public edition.** `publishEdition` also pushes `editions/<date>.md` and the RSS feed to a `gh-pages` branch, served free by GitHub Pages. Short summaries plus links only.
- **Hacker News source.** Add a yes/no "is this about AI?" check as a cheap local LLM activity, for continuity with the 2019 scraper.
- **Audio edition.** Local text-to-speech as a long activity with heartbeats that resumes from its last progress.
- **News-desk entity workflow.** A long-lived workflow that receives Signals such as "watch topic X" and uses continue-as-new to keep its history small.
- **LLM traces.** Langfuse Cloud Hobby (free, no card) while you iterate on prompts.

### Step 11: Retrospective (one sitting)

![Step 11 overview: Retrospective](docs/plan/step-11.svg)

- Write `LEARNING.md`: each mechanism you used, mapped to its Celery/RabbitMQ equivalent (Appendix A), plus one failure it would have prevented in your old Celery systems.
- List what transfers to Temporal use at work: patterns and judgment only. No code, data or accounts cross between the projects.
- Annotate the 17 November research files with the corrections in Appendix B.

---

## 6. Cost rules, assumptions and open questions

**Cost rules:**

1. **$0 is the default.** Everything in Phases One and Two runs at no cost.
2. **Paid work needs approval first,** one item at a time. On 2026-11-22 the owner relaxed the zero-cost constraint, so credits may now be used, but nothing is approved yet.
   - Before any paid step, get the owner's explicit "yes" for: what the item is, the spending cap, and how long it runs.
   - Record that in the decision log (Section 7.3).
   - Set the provider's own spending limit or budget alert, where it offers one.
   - Record the actual cost in that step's results.
3. **Local models only, unless an approved experiment says otherwise:** no `:cloud` Ollama models, and `OLLAMA_NO_CLOUD=1` set.
4. **Temporal Cloud (Step 7) needs approval,** because sign-up puts a card on file.
   - The guardrails from Step 7 still apply: calendar reminders set on day 0, an API key that expires by day 85, short retention.
   - Step 9 becomes a choice: leave by day 80 at $0, or stay at a measured, approved monthly cost.
5. **Never commit secrets to the public repo.** Temporal's profile file lives outside it, `.env*` is gitignored, and CI needs no secrets.
6. **GitHub Actions standard runners only:** larger runners are billed even on public repos.

**Assumptions:**

- Your Mac is on most mornings. If it isn't, catch-up runs the edition when it wakes, within 12 hours.
- A card on file for the 90-day Temporal Cloud trial is acceptable. You said so earlier, but Step 7 still needs a fresh go-ahead.
- A daily edition of up to about 20 stories finishes well within an hour. **Supported by evidence:** live summaries took 4–7 s each, which suggests roughly 2–3 minutes for 20 stories, although the excerpts were short (about 110 input tokens).

**Open questions, and where they get answered:**

| Question                                                                                                            | Answered in                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Does `ollama-ai-provider-v2` support structured output, with thinking turned off?                                   | **Answered in Step 0: yes**, for both `generateText` and `streamText`                                        |
| Do TS 7, Node type stripping and the Temporal bundler work together? Can Vitest host Temporal's test environment?   | **Answered in Step 1: yes to both.** No fallback needed.                                                     |
| What is the AI SDK 7 accessor for the final streamed object?                                                        | **Answered in Step 0:** `await result.output`                                                                |
| How should Next.js 16 externalize better-sqlite3 and the Temporal client?                                           | Step 5, following Temporal's Next.js sample                                                                  |
| What exactly is the schedule search attribute that gives the edition date, and how does the TypeScript SDK read it? | **Answered in Step 6:** `TemporalScheduledStartTime` (Datetime, server-set on schedule-started workflows); the workflow reads `workflowInfo().searchAttributes['TemporalScheduledStartTime']` (values decode to `Date[]`) and passes it to the `resolveEditionDate` activity — see the Step 6 results |
| Are there more Chinese AI sources with working RSS feeds?                                                           | Still open. Not done in Step 3; moved to Section 8 (Mandarin quality).                                       |
| How do you remove the payment method? (Only the button name is documented.)                                         | Step 9: the Billing Center, plus the support ticket                                                          |
| Does a future Temporal CLI upgrade keep the local SQLite file readable?                                             | Before upgrading: let editions finish and back up `.data/temporal.db`. Schedules can be recreated by script. |
| Will summaries of longer source texts stay fast? Excerpts so far were about 110 tokens. | Step 4, measured from the `llm_calls` table on the first full edition |
| Is local-model faithfulness good enough for a public site? | Step 8's self-check, or the optional experiment in Section 7.2 |
| Will the Chinese feed's connection timeouts keep happening? | Step 4, from the retry history in the Temporal UI |
| What is the Cloudflare Worker for, and what exactly fails in its builds? | The build logs are in the owner's Cloudflare dashboard, which the takeover review could not access. The role decision lands with the public-surface question (Sections 0.3 and 8); the build detail only matters once the Worker has a job. |
| Does adding the v1 vocabulary field hurt summary faithfulness or speed? | Step 4: compare `llm_calls` timings before and after, and spot-check that each term appears in its story's sources. |

---

## 7. Direction after Phase One (cost constraint relaxed)

### 7.1 Recommendation: what the first usable version (v1) is

**V1 = the daily bilingual edition from Steps 4–6, plus exactly one learning feature: a key-vocabulary list per story.**

- Each story already gets an English summary and a Chinese summary from the Step 3 activities. On its own, that is a translated digest — useful, but not yet the English-learning experience the owner wants from this project.
- The vocabulary list is the one addition (Step 4, item 6): 3–5 key terms per story, each with a short English definition and a Chinese gloss, produced by the same `summarizeStory` call. It is the smallest feature that turns every story into a small English lesson, it needs no new infrastructure, and the collected lists are exactly the raw material a later spaced-repetition feature would need (Section 8) — without building that feature now.
- Everything else on the learning side — listening, guided exploration, fuller translation help, and the podcast/audio edition — is deliberately **not** in v1. Each needs a surface or a pipeline that doesn't exist yet. They are recorded as exploratory goals in Section 8.
- A reference point: DailyBit (dailybit.cc, checked 2026-11-22) already publishes a daily digest over 92 blogs drawn from the same Karpathy list, with Chinese summaries and tags. A bilingual summary alone would duplicate that. The learning layer is this project's difference — and the Temporal system underneath it is its purpose.
- Sources for v1 stay the current seven AI feeds. The Karpathy OPML (about 100 Hacker News-popular blogs) is the expansion pool for later, not for v1: most of it is general tech writing rather than AI news, so adopting it needs the relevance curation recorded in Section 8.
- The v1 web surface is Next.js (the Step 5 console). NestJS stays out: the console's server actions are the only Temporal client the product needs, so a second server framework would have no job. It remains a sample worth reading (Section 2.1), not a component.

**And keep Phase Two exactly as planned, at $0.**

- Steps 4–6 are where the Temporal learning happens: the edition workflow, crash recovery, approval, schedules.
- Paying for anything would not make that learning faster or deeper.
- Credits become useful in two specific places, both optional and both needing approval (7.2). Neither should start before the work it depends on.

### 7.2 Paid options worth considering, ranked

| Rank | Option | Why it's worth it | Temporal lessons | Depends on | Cost |
|---|---|---|---|---|---|
| 1 | **Summary-quality experiment:** add a hosted frontier model as a second provider behind the existing `model` dependency, and compare it with the local model on a fixed set of about 20 stories | It addresses the biggest known weakness (0.4). An AI-first, bilingual site depends on faithful summaries and good Chinese. | Routing activities to different task queues; a fallback activity (local first, hosted on failure); handling rate limits with retry policies | Step 4, because it needs real editions to compare | **Unknown. Check the provider's current price before asking for approval.** The volume is small (about 20 stories at a few hundred tokens each), and a cap is set at the provider. |
| 2 | **Temporal Cloud beyond the trial:** Step 9 becomes "stay or leave" | You keep operating a live system instead of shutting down at day 80 | Running a namespace, the cost of Actions, operations | Step 7, and then a real usage measurement | The Developer plan bills per Action, with no base fee (pricing checked 2026-11-22). The monthly cost for this workload is an **estimate** until measured in Step 7. |
| 3 | **An always-on host for the worker,** so editions don't depend on the Mac being awake | It only matters if the site goes public and readers expect it on time | Deploying workers, versioning | A decision in Section 8 to go public | Unknown; price it if and when chosen |

**Not recommended now:**

- **Paid tracing:** Langfuse's free tier is enough.
- **Paid text-to-speech:** audio is a later goal.
- **Hosting a web UI:** none exists yet.
- **A paid API for story grouping:** try local embeddings through Ollama first, which is free (Section 8).

**How to run the rank-1 experiment once it's approved:**

1. Add the second provider as another value for `ActivityDeps.model`. The activity code doesn't change.
2. Pick 20 stories from real editions, and freeze their articles as fixtures.
3. Summarize each with both models.
4. For each summary, check faithfulness: every claim must be in the source. Also check Chinese fluency and the cost per story.
5. Record the result as a table in a new results block. Then decide: keep local, go hosted, or use the hosted model as a fallback.

### 7.3 Decision log

| Date | Decision | By |
|---|---|---|
| 2026-11-22 | Zero-cost constraint relaxed. Paid experiments are allowed only with per-item approval. Nothing approved yet. | Owner |
| 2026-11-22 | Phase One = Steps 0–3. It closes once actions W1–W4 in Section 0.5 are done. | Owner (proposed in this plan) |
| 2026-11-22 | Pull request #14 opened for Phase One. Merge is the owner's call. | Owner |
| 2026-11-22 | V1 defined: the bilingual edition plus one learning feature — a per-story key-vocabulary list, added in Step 4. Podcast/audio and the other learning features are deferred to Section 8 as exploratory goals. | Owner's direction, recorded in the takeover review |
| 2026-11-22 | The Cloudflare Worker is a placeholder for a possible future public surface, not the Temporal worker. Its failing Workers Builds check is recorded in Section 0.2 and does not block pull request #14. | Takeover review |
| 2026-11-22 | Source strategy confirmed: authoritative RSS only, no self-scraping; the Karpathy OPML is the curation mother-pool; topic weighting is tech / AI / finance-markets; the quality bar is substantive over generic. | Owner |
| 2026-11-22 | OPML curated expansion approved as a direction. A curation draft was prepared 2026-11-22 with a 16-feed first set proposed, in owner review; Step 4 still runs the current 7 feeds. Finance/markets is absent from that corpus, so it needs a separate sourcing pass. | Owner |
| 2026-11-22 | Podcast: the owner's destination is a bilingual news+podcast app. The podcast is recorded as a proposed goal in Section 8; sequencing is unchanged — Step 4's text edition comes first. | Owner |
| 2026-11-22 | Tooling latitude: the builder may add open-source, free-first tooling beyond the provided set (Jev/OpenRouter/Temporal). Small paid options are per-item proposals only; nothing is auto-approved. | Owner |

---

## 8. Future goals (not committed scope)

The owner may widen the app's goals after Phase One. They aren't defined yet, so nothing here is planned work. This section exists so new goals have a place to land, without quietly changing the current phases.

**Known direction:**

- A polished, modern, AI-first news site that works well in Mandarin and English.
- The repo began as a news-and-podcast app, so audio is a likely goal.
- An English-learning adventure built on the daily edition. V1 starts it with per-story vocabulary (Section 7.1); everything below in this section is the exploratory continuation, not committed scope.

**Candidates already noticed**, not committed:

- More Chinese sources. Only 1 of the 7 is Chinese today.
- Better story grouping: local embeddings or LLM judgments instead of headline words.
- A public site.
- An audio edition (Step 10).
- A **podcast edition**: the audio edition produced as a real listenable episode series (an episode feed, possibly a two-host format), beyond Step 10's single-voice stretch experiment. Needs a text-to-speech decision and a long, heartbeating activity design.
- **Deeper English learning** on top of the vocabulary v1 collects: spaced repetition of past stories' terms, listening drills built from the summaries and headlines, and guided exploration that walks through one story's language in depth.
- The **full Karpathy OPML corpus** (about 100 Hacker News-popular blogs — the list DailyBit draws its 92 blogs from) as a source pool. Most of it is general tech writing, not AI news, so adopting it changes the edition's character from "AI news" to "tech reading", and needs an AI-relevance filter or a curation pass first. That is an editorial decision for the owner, not just a longer source list.
- A NestJS service, if a real API boundary ever appears (for example, a public API for the editions). Deliberately left out today (Section 2.1).
- Bringing back the 2019 app's "save" and "notes" features.
- Hacker News as a source.

**Decisions to revisit when goals are defined:**

| If the goal involves… | Revisit |
|---|---|
| A public site with readers | Hosting for Next.js; copyright policy for published summaries; the license; uptime (the Mac's dev server versus Cloud or a host); local versus hosted LLM quality |
| Mandarin as a first-class language | The source list; Chinese-specific checks on summaries; how to avoid translating brand names (seen in 0.4) |
| Many users, or accounts | SQLite on one machine versus a hosted database; authentication |
| Audio | A text-to-speech choice; long-running activities with heartbeats |
| Spaced repetition or listening drills | The vocabulary data collected from v1 onward; a text-to-speech choice; console pages to practise in |
| Real-time or breaking news | A daily schedule versus continuous ingestion; cost per Action on Cloud |

**How to add a goal:**

1. Write it in one sentence in the table below.
2. List which rows of the "revisit" table it touches.
3. Draft it as a new phase, with steps in the same Do / Verify / results format.
4. Get the owner's approval before any implementation. A goal is committed only when it appears as an approved phase in Section 1.

| Goal (proposed) | Touches | State |
|---|---|---|
| Curated OPML source expansion (tech/AI/finance-weighted, substantive-over-generic) | Source list | Direction approved 2026-11-22; curation draft in owner review |
| Bilingual podcast edition of the daily brief (script derived from the same edition; EN+ZH) | Audio (TTS choice, long-running heartbeating activities) | Proposed, awaiting owner approval to draft as a phase after Step 4 |

---

## Appendix A: Celery/RabbitMQ to Temporal, quick map

| Celery / RabbitMQ | Temporal | Note |
|---|---|---|
| A task function | Activity | Runs at least once, so make it idempotent (Step 3) |
| Canvas plus your own state in a database | Workflow | Durable and replayed. Workflow code must be deterministic. |
| A queue and its routing | Task queue | Only dispatches work. Used here to isolate the LLM (Step 4). |
| `celery worker` | Worker | Runs sandboxed workflow code and ordinary activities |
| `autoretry_for`, `retry_backoff`, `countdown` | Retry policy | Celery countdown tasks wait in the worker's memory; Temporal's timers live on the server |
| `acks_late`, `reject_on_worker_lost`, broker timeouts | Start-to-close and heartbeat timeouts | Enforced by the server, not by the broker connection |
| Result backend `AsyncResult.state` | Query | Reads live business state (Step 5) |
| A database flag the task polls | Signal / Update | Pushes input into a running workflow. An Update also returns a result. |
| `beat` | Schedule | Time zones, overlap, catch-up, backfill (Step 6) |
| Feature flags during a migration | Patching / Worker Versioning | Step 8 |
| (none) | Durable execution and replay | The new idea. It removes Celery's "ghost task" problem. |
| Idempotent consumers | Same | An exactly-once *effect* still needs idempotency keys |

## Appendix B: Corrections to the 17 November research files

- **TypeScript workflows *can* call `Date.now()` and `Math.random()`.** The SDK replaces them with deterministic versions. What's forbidden is I/O and Node APIs.
- **Heartbeat progress lives at `Context.current().info.heartbeatDetails`,** not `Context.current().heartbeatDetails`.
- **Worker Versioning is now built around Worker Deployments** (Pinned or Auto-Upgrade), and Temporal recommends it where possible. The old Build-ID method is outdated, and patching remains the fallback.
- **Schedules run in UTC by default and take a `timezone`.** They don't use "server time".
- **Not every source in the research has a feed.** Anthropic has none at the usual URLs, and 机器之心's `/rss` returns HTML.
- **The "Subscriptions" template** is the separate repo `temporalio/subscription-workflow-project-template-typescript`, not part of `samples-typescript`.
- **The research's `starter/` isn't on this Mac.** Step 1 uses `@temporalio/create` instead.

## Appendix C: Key sources (checked 2026-11-22)

**Temporal**
- Pricing: temporal.io/pricing
- Billing: docs.temporal.io/cloud/billing (Delete Account, Usage, Credits)
- docs.temporal.io/cloud/api-keys
- docs.temporal.io/cloud/namespaces (deletion, retention)
- docs.temporal.io/develop/environment-configuration
- docs.temporal.io/develop/typescript/testing-suite
- ScheduleSpec API reference: typescript.temporal.io
- The sdk-typescript README (Node support, worker runtimes)
- samples-typescript (hello-world, fetch-esm, nextjs-ecommerce-oneclick, nestjs-exchange-rates, vercel-ai-sdk)
- Community thread: "Cannot get Temporal to stop billing me" (January 2026)

**TypeScript, Node and tooling**
- TypeScript: the "Announcing TypeScript 7.0" blog post (2026-07-08)
- Next.js: nextjs.org/docs/app/api-reference/config/typescript (TypeScript 7 support)
- Node.js: nodejs.org/api/typescript.html (type stripping); the nodejs/Release schedule (Node 24 Maintenance LTS, Node 26 Active LTS)
- pnpm: pnpm.io/settings (`allowBuilds`, `minimumReleaseAge`); "What's different in pnpm 12"

**LLM and supporting tools**
- Ollama: docs.ollama.com (OpenAI compatibility, structured outputs, context length, FAQ); ollama.com/library/qwen3.5
- AI SDK: ai-sdk.dev, "Generating Structured Data" (`Output.object`)
- npm registry: versions, peer dependencies and download counts for every package named
- Oracle Cloud: the "Always Free Resources" docs (A1 allowance, idle reclamation)
- GitHub: "About billing for GitHub Actions" (free standard runners and Pages for public repos)

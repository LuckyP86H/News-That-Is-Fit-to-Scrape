# Build record — LEARNING.md proposals 1+2 (source-material guard + dropped stories)

> **Superseded in part (review rework, 2026-11-27):** the empty-source skip
> described in "What was built" item 1 was replaced before merge by a
> source-material guard in `checkSummary`. See "Review rework" at the end.
> The dropped-stories record (item 2) and `edition:report` stand as built,
> with two drop reasons instead of three.

Owner decision 2026-11-27, from the first real unattended edition (2026-11-27
morning, published 18/20): story-13/story-19 were dropped with
`SummaryCheckFailed` by design but invisibly, and story-2 was **published**
with an empty source — an HN link to a tweet; the model summarized the fact
that there was nothing to summarize. This PR fixes both before Step 12 puts
editions on a public page. Base: master `caa087b`.

## What was built

1. **Empty-source skip (proposal 1).**
   - New activity `listEmptySourceStoryIds({ editionDate })` in
     `apps/worker/src/activities/stories.ts` (next to `clusterStories`): one
     DB read returning the edition's story IDs whose articles all have an
     empty or whitespace-only `excerpt` (a story with no articles also
     qualifies, vacuously).
   - Skip point: parent workflow, after `clusterStories`, behind the new
     patch gate **`empty-source-skip`** (mirrors the `hackernews-filter`
     precedent). Children start only for runnable stories; skipped stories
     are recorded immediately in `droppedStories` as `empty-source`. They
     are not published (no summary → the renderer's summaries inner join in
     `getEditionStories` already excludes them), not failed, and cannot
     wedge the edition. Caveat (fix round, Fix 3): that "not published"
     holds for a story with no stored summary; on a re-run of a date first
     produced by pre-PR code, a story with a pre-existing stored summary
     from that earlier run still renders/publishes (the renderer's
     summaries inner join includes it, and an already-published date's file
     never changes) — the drop record describes the current run's routing,
     and the harmful direction (new code publishing an unvetted summary)
     remains impossible.
2. **Dropped stories in the edition result (proposal 2).**
   - `packages/core/src/contracts.ts`: `StoryDropReason`
     (`'summary-check-failed' | 'empty-source' | 'failed'`), `DroppedStory
     { storyId, reason }`, and `droppedStories: DroppedStory[]` on
     `EditionProgress` (flows into `DailyEditionResult` and the progress
     query automatically).
   - Pure helper `storyDropReasonForError(err: unknown)` in `@newsroom/core`:
     walks a rejection's cause/failure structure (duck-typed, cycles safe)
     for a Temporal failure `type === 'SummaryCheckFailed'`.
   - In the `patched('story-workflows')` branch the parent now captures the
     `Promise.allSettled` results (no new commands): fulfilled →
     `storiesDone++`; rejected → `droppedStories.push({ storyId, reason })`.
   - Console (operator visibility only; the published edition is
     unchanged): the edition panel renders, mirroring the missing-sources
     line, `Dropped stories: story 2 (empty source), story 13 (summary
     check failed)` — label mapping in `apps/console/lib/progress.ts`
     (`droppedStoryReasonLabel` / `formatDroppedStories`), rendered by
     `apps/console/app/components/edition-panel.tsx`.

## Decisions and deviations

- **`storiesTotal` semantics unchanged**: it stays the clustered count;
  `storiesDone` counts successful children; `droppedStories` explains the
  gap.
- **Legacy (pre-Step-8) branch**: outcomes stay unrecorded, as when those
  histories ran. It now iterates `runnableStoryIds`, which equals
  `storyIds` on every history that can replay through it (they carry no
  `empty-source-skip` marker, so nothing was partitioned out) — hence
  command-identical for replay.
- **No database schema change / no migration** (deliberate scope line):
  the workflow result is the record for dropped stories; nothing is
  persisted to SQLite for them.
- One consequential test update beyond the new tests, found by the first
  CI run on this PR: `approval-workflow.test.ts` ("approve → published")
  asserted the pre-change invariant `storiesDone === storiesTotal`. The
  full-fixture edition clusters 20 stories, 3 of which are empty-source
  (feed items with no excerpt text), so with the skip it now correctly
  reports 17 done + 3 dropped/`empty-source`. The assertion now checks the
  new invariant — `storiesDone + droppedStories.length === storiesTotal`,
  with every drop in that run an `empty-source` skip — which is the
  proposal-1 behaviour working on the repo's own fixtures, not a
  regression. (That first CI run is also the first execution of the new
  time-skipping workflow tests: edition-workflow (a)–(e) and all other
  suites passed; this approval assertion was the only failure, 167/169
  tests passing.)

## Tests added

- Core (`packages/core/test/contracts.test.ts`): `storyDropReasonForError`
  — top-level and child-failure-nested `SummaryCheckFailed`,
  `applicationFailureInfo` shape, unrelated chain → `failed`, non-object
  inputs, cyclic chain.
- Worker activity (`apps/worker/test/stories.test.ts`):
  `listEmptySourceStoryIds` — single `excerpt: ''` article listed,
  whitespace-only listed, one non-empty excerpt among empties not listed,
  other editions' stories not listed.
- Worker workflow (`apps/worker/test/edition-workflow.test.ts`,
  time-skipping): new test (e) — an HN link-only story is skipped before
  any model call (no `llm_calls` row for it), the edition publishes, and
  the result carries `{ storyId, reason: 'empty-source' }`; test (d) now
  also asserts `summary-check-failed`; test (b) also asserts `failed`.
- Console (`apps/console/test/progress.test.ts`): fixtures updated for
  `droppedStories`; label/format tests for the panel line.

## Verification

Local (this VM):

- `pnpm typecheck` — pass.
- `pnpm lint` — pass.
- `pnpm exec vitest run packages/core/test apps/console/test
  apps/worker/test/{stories,editions,feeds,hackernews,llm,replay}.test.ts`
  — 13 files, 124 tests, all pass; **replay 6/6** (all fixtures in
  `apps/worker/test/replay.test.ts` still replay through the new code).
- `pnpm exec vitest run apps/worker/test/{profile,schedule,
  start-edition-cli,live}.test.ts` — 10 pass, 1 skipped (live, by design).
- `pnpm --filter @newsroom/console build` — pass.

Not runnable locally: the time-skipping workflow test files
(`edition-workflow`, `story-workflow`, `approval-workflow`,
`hackernews-workflow`, `news-desk`, `scheduled-edition`, `ping`,
`schedule-upsert`, `deep-dive`) need the Java test server and this VM has
no Java (`java: command not found`). CI is their arbiter — including the
new workflow test (e) and the extended (b)/(d) assertions.

No panel screenshot is attached: this build ran in an agent VM without a
live browser session to capture the running console. The exact line the
panel renders for the motivating case is:
`Dropped stories: story 2 (empty source), story 13 (summary check failed)`.

## Fix round (2026-11-27, clean-context adversarial review: SOUND WITH FINDINGS)

- **Fix 1 (should-fix, real crash) — console panel crashed on runs
  produced by pre-PR code.** Payloads from such runs have no
  `droppedStories` key, and the panel reads
  `progress.droppedStories.length` unguarded, so any pre-deploy date
  still resolvable (including the 2026-11-27 edition itself) threw a
  `TypeError`. Fixed at the normalization point: pure
  `normalizeEditionProgress` / `normalizeDailyEditionResult` in
  `apps/console/lib/progress.ts` default `droppedStories` to `[]` when
  absent, and `apps/console/lib/temporal.ts` applies them to both the
  progress-query and workflow-result paths. Console tests pin the
  old-shape payload (no key) normalizing to `[]` and rendering through
  the formatter without throwing.
- **Fix 2 (should-fix, live-progress regression) — per-child ticking
  restored in the `patched('story-workflows')` branch.** The first build
  applied `allSettled` outcomes only after ALL children settled, so
  `storiesDone` stayed 0 and child drops stayed invisible for the whole
  summarizing stage. Each `executeChild` promise is now tapped so its
  outcome is recorded as that child settles (success → `storiesDone++`;
  rejection → the dropped entry with its extracted reason), and the
  tapped promises are `allSettled`. Command-free: `executeChild` is
  still invoked synchronously in map order with identical
  workflowId/args/parentClosePolicy — replay 6/6 is the proof.
- **Fix 3 (should-fix, documentation) — re-run caveat.** The flat
  "not published" claim for skipped stories is qualified in §1 above:
  on a re-run of a date first produced by pre-PR code, a story with a
  pre-existing stored summary still renders/publishes; the drop record
  describes the current run's routing, and new code publishing an
  unvetted summary remains impossible.
- **Nit 1 — `storyDropReasonForError` hardened.** The walk is wrapped
  so any internal throw (e.g. a hostile throwing getter reached via
  `Object.values`) yields `'failed'` instead of throwing inside the
  workflow; a core unit test with a throwing-getter object pins it.
- **Nit 2 — PR-body claim precision.** The PR body's headline claim
  now reads that empty-source stories never reach the summarize/check
  child — no summary is generated from an empty source; the
  pre-clustering HN relevance check is unchanged (it still runs for
  link-only articles before clustering, as before this PR).
- **Nit 3 — deterministic panel ordering.** `formatDroppedStories`
  sorts a copy of the list by `storyId` (the workflow's array is not
  mutated), since empty-source entries are recorded before child
  failures regardless of ID; its unit test pins the sorted output for
  an out-of-order input.

Fix-round verification (local, this VM): `pnpm typecheck` pass;
`pnpm lint` pass; core + console vitest 71 pass (contracts 13,
progress 12 — including the new Fix 1 / Nit 1 / Nit 3 tests); worker
activity/feed/HN/LLM/replay vitest 58 pass with **replay 6/6**;
remaining worker files 10 pass / 1 skipped (live, by design);
`pnpm --filter @newsroom/console build` pass. The time-skipping
workflow tests still cannot run locally (no Java) — CI is their
arbiter.

## Alignment pass (2026-11-27, owner-directed)

The owner had the PR compared line-by-line against the LEARNING.md §6
proposal text. Three deviations and one naming difference were found; each
is resolved here on the record — none is left silent.

- **Proposal 1 placement — deviation confirmed, kept as built.** The
  proposal suggested putting the skip in an activity (clustering, or the
  start of `summarizeStory`) so no workflow commands change and no patch
  is needed. The build instead gates one activity call in the parent
  workflow behind `patched('empty-source-skip')`. Kept, because the
  alternatives cost more than they save: inside `clusterStories` the
  clustered set itself would shrink, so `storiesTotal` would stop being
  the clustered count and the skip would vanish from the very numbers
  proposal 2 exists to explain (activity results are recorded in
  history, so editions that already clustered keep their recorded story
  sets — the change would instead redefine the story sets of editions
  that cluster after the deploy, with no patch marker to tell the two
  meanings of one activity apart); at the start of `summarizeStory` the
  child still starts, the skip becomes an outcome the parent must
  special-case inside the `allSettled` accounting proposal 2 says to
  leave failing as today, and the database read repeats per story
  instead of once per edition. The patch gate is this codebase's
  established mechanism for exactly this situation (`story-workflows`,
  `render-v2`, `hackernews-filter`); replay 6/6 through the new code is
  the equivalence proof.
- **Proposal 1 threshold — deviation confirmed, empty-only kept.** The
  proposal's "empty or below a small threshold" was built as empty /
  whitespace-only. Kept, on evidence: the model's prompt
  (`formatSources` in `apps/worker/src/activities/llm.ts`) already
  includes each article's title alongside its excerpt, and the
  2026-11-27 story-2 prompt therefore included its title — the outcome
  was still a summary of nothing, so excerpt presence, not total text
  volume, is the operative signal. The self-check is the designed
  sufficiency gate for thin sources and demonstrably catches invention
  even from full sources (story-13's invented deadline); a near-empty
  excerpt that leads the model to invent lands there and is recorded as
  `summary-check-failed`. Excerpt length is in any case a poor proxy for
  information (boilerplate is long; a complete fact can be short), and
  any number chosen today would be tuned on a sample of one observed
  failure — proposal 3 itself warns against tuning on small samples.
  The drop-reason record this PR adds is the evidence base for
  revisiting a threshold later. The cost asymmetry also points this
  way: a too-aggressive threshold silently discards real stories every
  morning; the empty-only line discards nothing that has any source
  text.
- **Proposal 2 display surface — gap confirmed, filled with
  `edition:report`.** The proposal asked for the drop count and reasons
  in `install.sh --check` or a small `pnpm edition:report <date>`; the
  build shipped only the console panel line. `--check` is a shell
  script whose contract is install/agent/server state, working with
  system tools only; reading a workflow result there would mean
  finding a run across both workflow-ID spaces and parsing its result
  in shell — the fragile home for it. `edition:report`
  (`apps/worker/src/edition-report.ts`, with the pure formatter in
  `apps/worker/src/edition-report-format.ts`) mirrors the console's
  run-finding logic and the sibling CLI scripts instead: one command
  prints a date's outcome, story counts and the dropped list in the
  panel's exact wording, including a distinct `not recorded` line for
  runs executed by pre-PR code (whose results carry no `droppedStories`
  key at all — the owner's real 2026-11-27 edition among them).
- **Field name.** The proposal named the result field `storiesSkipped`;
  the build's `droppedStories` was kept: the list also carries child
  failures (`failed`, `summary-check-failed`), not only skips, and the
  name should say what the list contains.

### Alignment fix round (adversarial review: SOUND WITH FINDINGS)

- Test gap closed: the worker formatter's duplicated label map now has
  all three drop reasons pinned on the worker side (a `failed` drop in
  the finished-published case), and the running path's old-shape
  `not recorded` line is pinned too — previously both were pinned only
  through the console's copy or the finished path.
- CLI robustness: the top-level catch sets `process.exitCode` instead
  of calling `process.exit`, so the `finally` closes the Temporal
  connection on post-connect error paths too; `today` is computed
  lazily inside the parse try (an invalid `NEWSROOM_TIME_ZONE` no
  longer crashes with a stack trace when an explicit date is given);
  more than one argument is refused with a usage line instead of
  silently ignoring the extras; the catch-all message no longer claims
  the server was unreachable when the failure happened after connect;
  and a `TIMED_OUT` run renders as `timed out`. Exit-code semantics
  (0 whenever a report prints, 1 only when none could be produced) are
  now stated in the README block.

## Review rework (2026-11-27): empty-excerpt skip replaced by a source-material guard

**Why the skip was wrong (verified against `.data/newsroom.db`, edition
2026-11-27).** 10 of the 20 clustered stories had an empty excerpt (every
Hacker News link item, plus two qbitai items); 9 of them were published.
The skip would have halved the edition, dropping honest title-based
summaries such as story 1. An empty excerpt is the norm for HN link items,
not a defect.

**What the real defect is (verified).** Running the new guard over the
morning's 18 stored summaries flags 8, all genuine: summaries that talk
about the sources rather than the news, e.g. story 6 *"No news content
available to summarize."*, story 11 *"no content provided in source"*,
story 20 *"The source explicitly states '(none)' in the excerpt
section"*, and story 2. So story 2 was one of eight such stories that
morning, not the only one. The model fact-check cannot catch them: a
summary saying "there is no text" is faithful to no text.

**What replaced it.**
- `sourceMaterialProblems(summary)` in `packages/core/src/summary.ts`: a
  pure, deterministic check for meta-language in any of the four text
  fields. Narrow patterns: `excerpt(s)`, `body text`, `title-only`,
  `provided source/text/article`, `摘录`, `正文`, `没有任何文本/文字/内容`.
- `checkSummary` runs it before the model check. A hit returns
  `ok: false` with one problem that says what to write instead (state
  what the title says; never mention excerpts, missing text or the
  sources). No model call, so no `llm_calls` row. The child's existing
  path then does one re-summarize with that feedback, and drops the
  story as `summary-check-failed` if the second summary also fails.
- Removed: `listEmptySourceStoryIds`, the `empty-source-skip` patch gate,
  and the `empty-source` drop reason. Never deployed, so no history
  carries the marker and no replay concern. The workflow's child loop
  runs over `storyIds` again; replay 6/6.
- `PROMPT_VERSION` stays `v2`: bumping it would hide every earlier
  edition's summaries (the console and renderer join on the current
  version). The instruction reaches the model through the re-summarize
  feedback instead.

**Tests.** Core: the story-2 text is flagged in both languages; a normal
summary and the story-1 title-based summary pass. Activity: a meta-summary
fails the check with zero `check` calls. Edition (e): an HN link-only item
whose mock summary is a meta-summary is re-summarized once, dropped as
`summary-check-failed` with 2 summarize and 0 check calls, and the edition
publishes the other story. `pnpm check` on macOS (time-skipping tests
included): 186 passed, 1 skipped.

**Expected effect (estimate).** Some of the 8 will recover on the
re-summarize with feedback; the rest drop. Editions get shorter until
title-only stories have real text. Fetching the linked article's text for
link-only items is the follow-up that fixes the cause.


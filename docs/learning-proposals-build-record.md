# Build record — LEARNING.md proposals 1+2 (empty-source skip + dropped stories)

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

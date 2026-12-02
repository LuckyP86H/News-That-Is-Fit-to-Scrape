# LEARNING.md: Step 11 retrospective

**Status:** draft for the owner to finish, 2026-11-27. Step 12 does not open until this file is complete (plan.md, Step 11 and the Arc note above it).
**Scope:** Steps 0–10 as merged into `master` (PRs #14–#18, #20–#27), plus the first unattended scheduled morning, 2026-11-27.
**Labels:** *verified* means I checked it on the server, in a file, or in a recorded run; *viable* means it follows from the code or docs but I didn't run it; *estimate* means a judgment on a small sample; *uncertain* means I don't know yet.

What plan.md asks for here:

1. Every mechanism I used, mapped to its Celery/RabbitMQ equivalent (Appendix A), plus one failure it would have prevented in my old Celery systems.
2. What transfers to Temporal at work: patterns and judgment only.
3. The 17 November research files, annotated with Appendix B's corrections.

---

## 1. Mechanisms, mapped

I've used Celery and RabbitMQ for years, so this is the translation table I wish I'd had on day one. "Where" is the step that first made the mechanism load-bearing.

| What I used | Where | Closest Celery/RabbitMQ thing | What's actually different |
|---|---|---|---|
| Activity (`fetchFeed`, `summarizeStory`, `publishEdition`, …) | 3–4 | A task | Same at-least-once contract, so idempotency is still my job. The kill test caught a finished activity re-running as a no-op after its completion report died with the SIGKILL (Step 8, *verified*). |
| Workflow (`dailyEditionWorkflow`) | 4 | A canvas (chain/group/chord) plus my own state rows | It's plain code that gets **replayed**. Its state lives in the event history, not in a DB row I update by hand. |
| Task queues `newsroom` and `llm`, with one model call at a time on `llm` | 4 | A dedicated queue with a `-c 1` worker | Mostly the same idea. The queue only routes work; it doesn't hold state. |
| Retry policy, non-retryable `ApplicationFailure` | 4 | `autoretry_for`, `retry_backoff`, `countdown` | The backoff timer lives on the server, not in a worker's memory. A non-retryable type (`EditionNotRendered`, `SummaryCheckFailed`) is part of the contract, not an exception I hope nobody catches. |
| Start-to-close and heartbeat timeouts on the `llm` activities | 4 | `acks_late` + `reject_on_worker_lost`, broker/visibility timeouts | The server enforces them per activity. A 30 s heartbeat replaces guessing a broker timeout that has to fit the slowest LLM call. |
| Fan-out with partial failure (`Promise.allSettled` over story children) | 4, 8 | `group` / `chord` | One failed story doesn't fail the edition. In Celery a failed chord header task means the callback never runs unless I write the error handling around it. |
| Replay test against committed histories | 4, 8 | None | A deploy check for in-flight work. Celery has nothing like it. |
| Query (`progressQuery`) | 5 | `AsyncResult.state` / a custom result-backend meta | It reads live business state from the running workflow, not a status string I remembered to write. |
| Update with validator (`approveUpdate`, `rejectUpdate`) | 5 | A DB flag the task polls | It's synchronous: the caller gets the refusal back ("Cannot approve: … stage: summarizing", *verified*). The validator rejects bad input before anything is written to history. |
| `condition` with a timeout (the approval wait) | 5 | A countdown task plus a poll loop | A 2-hour wait is a durable timer on the server. Nothing sits in a worker for those two hours. |
| Schedule (`daily-edition`: 06:30 America/Toronto, SKIP, 12 h catch-up, backfill) | 6 | `celery beat` | Time zone, overlap policy, catch-up and backfill of a specific past slot are server features. No single beat process to keep alive, and no risk of a second beat double-firing. |
| Child workflow `storyWorkflow`, parent-close policy TERMINATE | 8 | Subtasks spawned from a task, plus `revoke` | Each child has its own history and ID (`story-<id>`). Closing the parent closes the children; `revoke` doesn't cascade. |
| `patched()` / `deprecatePatch()` | 8 | Feature flags; or "drain the queue, then deploy" | Old runs keep taking the old path, and the history marker records which one each run took. |
| Signals + continue-as-new (`newsDeskWorkflow`) | 10 | A DB row plus a periodic task | A long-lived entity with its own inbox, whose history resets before it gets too big. |
| AI SDK plugin: model calls and tools become activities (`deepDiveWorkflow`) | 10 | None | A durable agent loop. The plugin also changed how *every* workflow bundle is built (lesson 4 below). |
| Profiles via `loadClientConnectConfig()` (`local` / `cloud`) | 7-prep | `BROKER_URL` in settings | Switching clusters is config only. Step 7 never ran, so that's *viable*, not proven. |

### The one failure it would have prevented

Failures I know happen in Celery/RabbitMQ systems in general. I didn't reproduce any of them here:

- **Long tasks plus `acks_late` versus RabbitMQ's `consumer_timeout`.** RabbitMQ closes the channel, and the task is redelivered and runs twice. Temporal's per-activity heartbeat timeout fixes this directly.
- **A deploy changes a task's signature while messages are still queued.** Old messages fail with a `TypeError`. Step 8's replay fixtures plus `patched()` catch the same class of break before it ships.
- **A chord callback that never fires** because one header task failed. `allSettled` over child workflows covers this.

> **TODO(owner):** name *one* real incident from your own Celery systems (no employer details: just the failure shape, how you found it, and what it cost). Then say which mechanism above would have prevented it, and whether it would have fully prevented it or only made it visible sooner.

---

## 2. What the build taught me: the sharp edges

Each of these came from a recorded run or a review round, not from the docs.

1. **A plain `Error` thrown in workflow code doesn't fail the workflow; it wedges it.** The SDK treats it as a workflow-*task* failure and retries forever. I hit this twice: input validation (Step 5) and the story check (Step 8). Use `ApplicationFailure.nonRetryable` when a failure is meant to be final. *(verified)*
2. **Replay is the source of every rule.** Two swapped activity calls gave `[TMPRL1100] Nondeterminism error`. The in-flight run couldn't even accept a reject update until matching code came back. *(verified, Step 8)*
3. **`deprecatePatch` returns `void` in SDK 1.26.** It isn't a boolean gate. That's fine for a layout-only change like `render-v2`, but impossible for a structural one like `story-workflows`, which stays `patched()` for as long as old fixtures must replay. *(verified)*
4. **Adding an agent workflow changed hosting for all the others.** The AI SDK plugin prepends Web-API polyfills to the workflows bundle, so a worker without the plugin fails *every* workflow task. *(verified, Step 10)*
5. **Type parameters on `defineUpdate` are compile-time only.** Malformed update arguments were accepted at runtime until the validators checked them. *(verified, Step 5 review, CI run 45407237049)*
6. **Schedule-started runs don't get my workflow IDs.** The schedule's `workflowId` is one static string, so the console's `edition-<date>` lookup missed scheduled runs and offered a duplicate "Run now". Overlap SKIP also can't see manual runs. Fixed with a visibility lookup on `TemporalScheduledById` / `TemporalScheduledStartTime`. *(verified, Step 6 review)*
7. **The time-skipping test server is a different server.** It doesn't define `TemporalScheduledStartTime`, so the dating tests run on `createLocal()`. *(verified, CI run 45431616447)*
8. **Server availability and worker availability are different things.** The schedule survives a server restart on the same `--db-filename`. An edition still needs a worker *and* Ollama running. *(verified, Step 6)*
9. **Proof runs consume state.** Clustered articles don't re-cluster, so a second proof edition can legitimately have 0 stories. Every proof run needed an app-DB reset. *(verified, Step 8)*

---

## 3. First unattended morning: 2026-11-27

My first real data point: the scheduled path on the Mac, with nobody watching.

| | Result | Label |
|---|---|---|
| Fired | Schedule `daily-edition` at 06:30 local; parent `daily-edition-workflow-2026-11-27T11:30:00Z` | verified (Temporal server) |
| Outcome | COMPLETED in about 11 min 19 s: `stage: published`, `storiesDone 18`, `storiesTotal 20`, `missingSources []` | verified |
| File | `.data/published/2026-11-27.md`, written at 06:41 | verified |
| Infra | No infrastructure failures, and `missingSources` empty | verified |
| Skips | story-13 and story-19 FAILED with `SummaryCheckFailed`: summarize → check, twice, then `discardSummary`. The parent's `allSettled` fallback held | verified |
| story-13 | **The gate worked.** The summary invented a "registration deadline approaching" that the source doesn't contain | verified (read by hand) |
| story-19 | **Probably a checker false negative.** The excerpt literally says "the same day that Anthropic entered the public market", and the checker rejected that claim as unconfirmed | estimate (one sample) |
| story 2 | **A gap the gate didn't catch.** Published as "Title-only listing lacks body text for story on Claude": an HN item linking to a tweet, with an empty excerpt. The summarizer wrote a meta-summary about the missing text, vocabulary list included, and it passed the check, because a summary that says "there's no text" is faithful to no text | verified |
| Visibility | The skips show up only as Failed child workflows in the UI. The edition result has no skipped count and no reasons, so the morning check means digging | verified |
| Model | The worker's default `newsroom-qwen`. `NEWSROOM_MODEL` isn't set in the LaunchAgent. Before today, almost every recorded edition (Steps 4–8) ran on `qwen3:0.6b` in the build VM | verified (`llm_calls`: all 86 calls that morning were `newsroom-qwen`; 2 of 29 summarize calls returned not-ok and were retried) |

**Trend so far** (two editions with the self-check):

| Edition | Published | Skipped | Duration | Suspected false negatives |
|---|---|---|---|---|
| 2026-11-26 (Step 10 state check, throwaway storage) | 16/20 | 4 | ~18 min | 2 of 4 *(estimate)* |
| 2026-11-27 (first scheduled morning) | 18/20 | 2 | ~11 min 19 s | 1 of 2 *(estimate)* |

That's 3 suspected false negatives in 6 skips, and 1 confirmed catch. Six samples isn't a rate. It's a reason to start counting. The shorter run time today probably comes partly from fewer re-summarize cycles. *(uncertain: not measured)*

**Still open (Step 6 gate):** the second unattended morning (2026-11-28) and the reboot check.

---

## 4. What worked, what hurt

**Worked:**

- **The kill test.** It's what convinced me that durable execution is real, not marketing: SIGKILL mid-edition, restart, and exactly one summary per story and one publish. *(verified ×3 in Step 4; once more in Step 8, re-run solo)*
- **Replay fixtures in CI.** Six committed histories now guard every workflow change. The negative-control mutation in Step 8's review failed replay, as it should.
- **Failing a story instead of the edition.** Two mornings of skips, and the edition published both times.
- **Fixing the design, not just the symptom, in review rounds.** Persisting rejections, the console's dual-ID lookup, the HN verdicts table. Each was a real hole that "the tests pass" didn't show.

**Hurt:**

- **The test frames diverge.** `createTimeSkipping` stalled in the build VM (no Java), so local tallies ran on `createLocal` and CI was the only arbiter for the committed frame. Every record has to say which frame it used.
- **Almost every proof edition before today ran on a 0.6B model.** They proved the plumbing, never the quality. Today's morning is the first real-model sample, and it immediately showed a quality gap no test covers (story 2).
- **The records grew long.** plan.md is over 1,800 lines, and the fix-round notes outweigh the step text.
- **Visibility.** The Temporal UI answers "what ran"; it doesn't answer "what did I lose today and why".

> **TODO(owner):** how long Steps 0–10 actually took you (evenings, roughly), against the plan's estimates.
>
> **TODO(owner):** what was hardest to *think* in Temporal coming from Celery, and what clicked first. One or two sentences each, your own words.
>
> **TODO(owner):** would you choose Temporal for this project again, knowing what you know now? Yes or no, and why.

---

## 5. What transfers to Temporal at work

Patterns and judgment only. No code, data or accounts cross between the projects.

- **Design the history, not just the code.** Every activity call, timer and child is an event that gets replayed forever, so decide what's an activity before writing the workflow.
- **Make failure types part of the contract.** Non-retryable failures get named types. A plain throw in workflow code is a bug.
- **Commit a replay fixture from every real shape of run.** That covers each patch boundary, each new branch, and one child. Run replay in CI.
- **Use `patched()` for anything that changes commands.** Use `deprecatePatch` only when both paths issue identical commands. Keep the structural patches until their fixtures can retire.
- **Validate update arguments at runtime in the validator.** The types don't do it.
- **Don't rely on workflow IDs for runs a Schedule starts.** Find them through visibility search attributes.
- **Content lives outside Temporal history.** SQLite holds editions here. That's what makes a cluster cutover (Step 9's design) a schedule re-create plus a drain, not a data migration.
- **A plugin can change the bundle for every workflow on a worker.** Treat adding one as a worker-wide change.
- **Isolate the scarce resource on its own task queue** (here, one local model call at a time).

> **TODO(owner):** cross out anything here that doesn't apply to how your team runs Temporal, and add the one pattern you'd bring up first in a design review.

---

## 6. Before Step 12: proposals for the owner to accept

Step 12 puts editions on a web page and Step 14 reads them aloud, so the gaps from section 3 stop being private. Each item is a **proposal**. Accept, change or drop it.

1. **Empty-excerpt guard.** Skip, with a recorded reason, any story whose source text is empty or below a small threshold before it's summarized. Put it in an activity (clustering, or the start of `summarizeStory`), not in workflow code, so no workflow commands change and no patch is needed. *(viable)* Add a test with an HN item that links to a tweet.
2. **A skip count and reasons in the edition result.** Add `storiesSkipped: [{ storyId, reason }]` to `dailyEditionWorkflow`'s result, built from the `allSettled` results the parent already has. Show it in `install.sh --check` or a small `pnpm edition:report <date>`, so the morning check is one command. A return value isn't compared on replay *(viable: confirm with the replay suite)*. Keep the child failing as it does today: the fixtures pin that path.
3. **Track the checker's false-negative rate across mornings.** For each skipped story, record the checker's reason and a hand label (caught / false negative / unclear) in a short log. Revisit the checker prompt after about 10 mornings or 20 skips, whichever comes first. Until then, don't tune it on a sample of 6.
4. **Close the Step 6 gate first.** Check the 2026-11-28 morning and the reboot, then tick the Verify boxes in plan.md.
5. **Record the model per edition.** `llm_calls` confirms 2026-11-27 used `newsroom-qwen`; say so in the edition result or report, so quality samples are never confused with plumbing proofs again.

> **TODO(owner):** mark each of 1–5 as accepted / changed / dropped. Accepted items go into Step 12's "Needs" line, or into a small pre-Step-12 PR.

---

## 7. Appendix B: research-file annotations

Not done in this draft. The four 17 November research files live outside the repo, on the owner's Mac. Appendix B's seven corrections are listed in plan.md, ready to copy in.

> **TODO(owner):** add Appendix B's corrections to those four files (a dated "Corrections, 2026-11-27" block at the top of each is enough), then tick this section.

# Step 9 exit day: leaving Temporal Cloud runbook (owner actions)

This is the ordered checklist for the end of the Temporal Cloud window
(plan-archive.md, Step 9): decide on day 60, and — for the leave options — execute
on days 75–80, at least 10 days before the 90-day credit expires. It was
prepared ahead of time, like the Step 7 signup runbook
(`docs/step-7-cloud-signup.md`), so exit day is execution, not design.
**Nothing in this runbook has been done yet, and none of it can be:**
Step 7 was never executed — no Cloud account exists, no namespace was
created, and the 90-day clock has never started. Every "day N" below is
counted from a signup day that has not happened.

**Do not start this runbook until all of these hold:**

1. Step 7 was executed: the newsroom is actually running against a
   Temporal Cloud namespace through the `cloud` profile, and the day-0
   calendar reminders (days 60, 75, 80, 85, 90) exist.
2. The day-60 decision below has been made — and for Option C, the owner
   has approved the measured monthly cost (plan Section 7.2). Staying is
   the only option that costs anything; it is never the default.
3. For Options A and B, the work happens inside days 75–80, so the
   account is deleted at least 10 days before the credit expires
   (plan Step 9, Verify). Steps 1–3 must start by day 79 at the
   latest, because step 4 falls the day after step 3 — a day-80 start
   puts namespace deletion on day 81 and misses the Verify
   requirement; day 80 is the deletion deadline, not a safe start
   date. Steps 1–3 are one sitting's work and must also be finished
   by the end of day 79, and steps 5–6 follow step 4 on the same day,
   so the account itself is deleted on day 80 at the latest, as the
   exit-day checklist requires.

## What already works, and why exit day needs no new code

The exit is the Step 7 cutover run in reverse, over the same machinery:

- Every Temporal call site — the worker, the console, `start-edition`,
  `schedule:upsert` — connects through `loadClientConnectConfig()` from
  `@temporalio/envconfig`, reading the profile named by
  `TEMPORAL_PROFILE` from Temporal's own config file (on macOS:
  `~/Library/Application Support/temporalio/temporal.toml`, outside this
  repo). Switching back is setting `TEMPORAL_PROFILE=local` again; no
  code changes. `apps/worker/test/profile.test.ts` pins both profiles.
- Schedules do not move between servers. The local schedule is recreated
  by the same idempotent script as on day 0: `pnpm schedule:upsert`
  creates it, or updates it in place — and an update also unpauses, which
  is what the local schedule needs, because the Step 7 cutover paused it.
  `apps/worker/test/schedule-upsert.test.ts` (added in this prep) pins
  that sequence against a real server: create → pause → re-upsert →
  updated and unpaused.
- Nothing important lives only in Temporal's history: edition content is
  in the local SQLite database and `.data/published/` (plan Step 9, "You
  learn"). Deleting the namespace loses workflow history, not editions.

## The one correction this prep makes to the plan

The plan's Step 9 originally offered `temporal cloud namespace delete`
as a CLI alternative for deleting the namespace. **It does not exist.**
The pinned Temporal CLI is 1.10.1, verified against the actual binary
during this prep:

```text
$ temporal --version
temporal version 1.10.1 (Server 1.32.2, UI 2.56.4)

$ temporal cloud
... (top-level help: activity, batch, completion, config, env, help,
     nexus, operator, options, schedule, server, task-queue, worker,
     workflow — no `cloud`)
Error: unknown command            (exit 1)
```

Namespace deletion is a **Cloud UI operation** (Edit → Delete Namespace,
type `DELETE`), exactly as the plan's Option A item 4 already listed
first. The plan text has been corrected in this prep (the Step 9 "Uses:"
line and item 4; Option B inherits item 4 by reference), and the
correction is recorded in the Step 9 prep note in plan-archive.md — the same
correction Step 7's prep made for API-key creation. Every other command
in this runbook was checked against the same binary: `schedule toggle /
describe`, `workflow list / describe / terminate` and `config set / get /
list / delete / delete-profile` all exist in 1.10.1.

## Rehearsed locally — what that proves, and what it doesn't

Every server-agnostic command below was rehearsed on 2026-11-25 against
**local dev servers and a scratch config file** — no Cloud account, no
Cloud contact:

- Two dev servers stood in for the two sides: one on `localhost:7239`
  behind a scratch profile named `cloud`, one on `localhost:7240`
  behind `local`. The scratch `cloud` profile was first built with the
  real shape (endpoint `newsroom.scratch-account.tmprl.cloud:7233`,
  namespace `newsroom.scratch-account`, an `api_key`, `tls`) using the
  `temporal config set` commands from the signup runbook, then repointed
  at the stand-in server for the server-contact steps: address and
  namespace changed to the stand-in's, `api_key` and `tls` removed —
  a local dev server speaks neither TLS nor API-key auth and has no
  `newsroom.<account-id>` namespace. **The rehearsal therefore proves
  profile selection and command shape only, not TLS or API-key auth**
  (the same caveat the Step 7 prep recorded).
- `TEMPORAL_PROFILE=cloud pnpm schedule:upsert` printed
  `Schedule daily-edition created: 06:30 America/Toronto daily, overlap
  SKIP, catch-up 12 hours`. `temporal schedule toggle --profile cloud
  --schedule-id daily-edition --pause` then showed `Paused true` with the
  pause note in `schedule describe`.
- A stand-in workflow execution (`rehearsal-exit-check`, run
  `01a212f5-dade-7e13-a81f-cbe79f9c43a8`) was started with no worker
  running, listed as `Running`, then terminated; afterwards
  `temporal workflow list --profile cloud --query 'ExecutionStatus = "Running"'`
  printed nothing, and the full list showed only the closed
  (`Terminated`) execution.
- Switch-back: `TEMPORAL_PROFILE=local pnpm schedule:upsert` created the
  schedule on the local stand-in; after pausing it, a second upsert
  printed `Schedule daily-edition updated: …` and `schedule describe`
  showed `Paused false`. `schedule toggle --unpause` was also run and
  also returns `Paused false`.
- Profile cleanup: `temporal config delete --profile cloud --prop
  api_key` removed just the key; `temporal config delete-profile
  --profile cloud` removed the profile; `temporal config list` then
  showed only `local`, and the scratch config file contained only the
  `local` profile.

Steps that cannot be rehearsed are marked where they appear, each with
its reason. The ones that exist **only in the Cloud UI** — retention
change, namespace deletion, the Billing checks, account deletion —
carry *(Cloud UI — not executable before signup)*. The support ticket
(step 7) and the card-statement check (step 9) carry their own
markers: neither is a Cloud UI screen, and each is tied to a point in
the Cloud window that has not happened. Nothing about the marked steps
was rehearsed, because there is nothing to rehearse them against; the
runbook states what the operator will see and do, from the plan and
the product's documented flows.

## Day 60: decide

- **Option A (recommended):** move the newsroom back to the local dev
  server, permanently. $0. Sequence below.
- **Option B:** shut the project down. $0. Deltas below.
- **Option C:** stay on Cloud — **owner approval required**, of the
  monthly cost measured in Step 7 (Billing → Usage, and the Actions-per-
  edition figure recorded during the Step 7 verify). If approved: record
  the decision in plan Section 7.3, keep the weekly usage check, and
  rotate the API key before it lapses — the key created in Step 7 was
  set to expire on or before day 85, and the worker stops connecting
  when it does. Rotation, in order: create the replacement key in the
  Cloud UI before the old one lapses; set it on the `cloud` profile
  (`temporal config set --profile cloud --prop api_key --value <the new
  API key>`, mirroring the signup runbook); reload the worker
  LaunchAgent and restart the console; verify the connection works
  (`temporal workflow list --profile cloud` answers, and the next
  scheduled edition runs); only then revoke the old key in the Cloud
  UI. See `docs/step-7-cloud-signup.md` for the key-creation and
  profile steps in full. If not approved: do Option A, inside the
  same days 75–80 window — so put the measured cost in front of the
  owner at day 60, not day 79.

## Option A, days 75–80, in order

### 1. Pause the Cloud schedule and set retention to 1 day

```sh
temporal schedule toggle --profile cloud --schedule-id daily-edition \
  --pause --reason "Step 9 exit: returning to the local dev server"
temporal schedule describe --profile cloud --schedule-id daily-edition
```

Expect `Paused true` and your reason in `Notes`.

Then, before draining anything, set retention. *(Cloud UI — not
executable before signup.)* In the Cloud UI, open the `newsroom`
namespace's settings and set retention to **1 day**. A closed workflow
history keeps the retention policy in effect at the moment it closed
(Temporal's Cloud namespace docs), so retention must be 1 day *before*
the drain closes anything — otherwise every history closed during the
drain keeps the prior 7-day policy and this change shortens nothing.
Closed histories stay in storage until retention expires, even after
the namespace is deleted, so this shortens the tail. There is no CLI
command for this in 1.10.1.

### 2. Drain the namespace

With the schedule paused and retention set, check what is still open
in the namespace:

```sh
temporal workflow list --profile cloud --query 'ExecutionStatus = "Running"'
```

- If it prints nothing, the namespace is already drained.
- Otherwise the namespace drains by its **parent runs only**. An
  edition runs as one `dailyEditionWorkflow` parent with one
  `story-*` child per story underneath it, and the children appear
  in the list too. The parents are the runs whose IDs name an
  edition: a manual run is `edition-<date>`; a schedule-started run
  carries a server-generated, schedule-prefixed ID (for example
  `daily-edition-workflow-<start-time>`).

  **Never terminate a `story-*` execution individually.** The
  children run with parent-close policy `TERMINATE`, and the parent
  awaits them with `Promise.allSettled` — so to the parent, a
  terminated child looks like any other failed story: it carries on
  without that story and can render and publish a *partial* edition,
  instead of the edition stopping. Closing children one by one does
  not drain an edition; it silently edits one.

  For each parent, either wait for it to finish (an edition takes
  minutes; check again with `workflow list`, or
  `temporal workflow describe --profile cloud --workflow-id <id>`),
  or terminate the parent itself — a namespace can only be deleted
  once every workflow is closed:

  ```sh
  temporal workflow terminate --profile cloud --workflow-id <parent-id> \
    --reason "Step 9 exit: draining the namespace before deletion"
  ```

  Terminating the parent closes its `story-*` children with it,
  through the parent-close policy; that is the only way a child is
  ever closed in this step. If an entry's kind is not obvious from
  its ID, `workflow describe` shows its workflow type — do not
  terminate anything until you know it is a `dailyEditionWorkflow`.
- Re-run the `ExecutionStatus = "Running"` query until it prints
  nothing. (`schedule describe`'s `RunningWorkflows` field should also
  read `[]`.) Only then move on. All commands in this step were
  rehearsed (see above).

If a `newsDeskWorkflow` run (the Step 10 news desk) exists by exit
day, it is the exception to the wait-or-terminate-parents rule above:
the desk is a long-lived entity workflow that never finishes on its
own — continue-as-new keeps it `Running` — so waiting for it never
completes. If one appears in the list, first query it
(`newsDeskQuery`) and record its topics/state if the watchlist should
survive, then terminate the desk explicitly. Its final history
captures the retention policy in effect when it closes — one more
reason step 1's retention change comes first.

### 3. Switch back to local and prove it

1. Make sure the local dev-server LaunchAgent is loaded again (the
   signup runbook allowed unloading it during the Cloud window), so the
   persistent server from Step 6 is running with its `--db-filename`
   database. If it was unloaded during the Cloud window:

   ```sh
   launchctl load ~/Library/LaunchAgents/com.newsroom.temporal-server.plist
   ```

2. Clear the environment overrides first. `TEMPORAL_ADDRESS`,
   `TEMPORAL_NAMESPACE` and `TEMPORAL_API_KEY` override the profile
   file (the profile tests pin this precedence), so check for all three
   and clear them wherever they may be set — the worker LaunchAgent's
   `EnvironmentVariables`
   (`~/Library/LaunchAgents/com.newsroom.worker.plist`), the shell that
   runs the console, and the operator shell running these commands —
   *before* the proof below. Afterwards only `TEMPORAL_PROFILE` should
   be set; `env | grep ^TEMPORAL_` is the check. (step 8's removal of
   the API key from the profile file is a different thing and still
   happens at the end.)
3. Point the worker and console back: set `TEMPORAL_PROFILE=local` in
   the installed worker LaunchAgent
   (`~/Library/LaunchAgents/com.newsroom.worker.plist`) and in the shell
   that runs the console, then reload the worker agent:

   ```sh
   launchctl unload ~/Library/LaunchAgents/com.newsroom.worker.plist
   launchctl load ~/Library/LaunchAgents/com.newsroom.worker.plist
   ```

   The console process must also be restarted — stopped and started
   again in the cleared shell — so it picks up the cleared environment
   and the `local` profile.
4. Recreate / unpause the local schedule (the script is idempotent; if
   the schedule still exists from before the cutover, the update also
   unpauses it — rehearsed, and pinned by
   `apps/worker/test/schedule-upsert.test.ts`):

   ```sh
   TEMPORAL_PROFILE=local pnpm schedule:upsert
   ```

   Expect `Schedule daily-edition created: …` or
   `Schedule daily-edition updated: …`, with next-run times listed. (If
   you prefer the explicit form, `temporal schedule toggle --profile
   local --schedule-id daily-edition --unpause` does the unpause alone;
   it was rehearsed too — but the upsert also re-pins the spec, so it is
   the recommended single step.)
5. Run one manual edition locally:

   ```sh
   TEMPORAL_PROFILE=local pnpm --filter @newsroom/worker start-edition
   ```

   Verify it explicitly: `temporal workflow describe --profile local
   --workflow-id edition-<date>` shows the run `Completed`, and the
   edition file is present in `.data/published/`. Local editions are
   now flowing again; the Cloud side is idle and paused.
6. If the news desk was in use on Cloud, restart it locally as part of
   this proof, restoring the topics recorded during the drain (step
   2), before the deletion gates below.

**Gate:** do not proceed to the deletion steps (4 and 6) until the
first post-return scheduled local edition — the next 06:30
`daily-edition` run after the switch-back — has completed and
published locally. Check via `temporal schedule describe --profile
local --schedule-id daily-edition`, the local workflow list, and
`.data/published/`.

### 4. The next day, delete the namespace

Before you delete: confirm the operator holds Namespace Admin
permission on the `newsroom` namespace, and confirm namespace deletion
protection is off in the namespace settings.

*(Cloud UI — not executable before signup.)* Wait until the day after
step 3 (this is why steps 1–3 start by day 79 — deletion lands on day
80 at the latest), and only when step 3's gate holds — the first
post-return scheduled local edition has completed and published
locally — re-run step 2's `ExecutionStatus = "Running"` query one last
time (it must still print nothing), then in the Cloud UI: open the
namespace → **Edit → Delete Namespace**, and type `DELETE` to confirm.

There is **no CLI alternative**: `temporal cloud namespace delete`
does not exist in the pinned CLI 1.10.1 (see "The one correction"
above). Do not improvise one, and do not upgrade the CLI on exit day to
go looking for one.

### 5. Check Billing: no new usage, nothing owed

*(Cloud UI — not executable before signup.)* Billing → Usage: no new
usage after the deletion. Billing → Credits: credit remaining, nothing
owed. If either shows a charge, that is what the step 7 ticket is for —
note the details before opening it.

### 6. Delete the account

Before deleting the account, confirm no other namespaces (scratch/test) remain on it.

*(Cloud UI — not executable before signup.)* Billing → Plan →
**Delete Account**. The docs say: "Permanently deleted accounts will
immediately cease billing and be scheduled for full deletion within
72 hours."

### 7. Get the closure confirmed in writing

*(Support ticket — not executable before signup: it asks for written
confirmation that an account is closed, and no account exists yet.)*
Open a ticket at support.temporal.io asking for written confirmation
that the account is closed and nothing more will be charged. Keep the
reply with the project's records. This step exists because in
January 2026 a user on Temporal's forum reported charges continuing
after deleting their account — the plan's caution, kept verbatim in
spirit: get it in writing, don't assume the UI flow is the end of it.

### 8. Remove the `cloud` profile and its API key locally

On the owner's Mac, against Temporal's real profile file (the commands
were rehearsed against a scratch file; `--profile` must be explicit for
`delete-profile`):

```sh
temporal config delete --profile cloud --prop api_key
temporal config delete-profile --profile cloud
temporal config list
```

Expect `config list` to show `local` (and whatever else predates the
Cloud window) but no `cloud`. If the key was supplied through the
`TEMPORAL_API_KEY` environment variable instead of the profile file
(the signup runbook's alternative), there is no key in the file to
delete — unset the variable wherever it was set (shell profile,
LaunchAgent environment) and still run `delete-profile` for the
profile's address/namespace entries.

### 9. After day 90, check the card statement

*(Card-statement check — not executable before signup: it falls after
day 90 of a Cloud window that has not started.)* The credit has
expired by then and the account is deleted. Check the
card statement for any Temporal charge. Any charge that appears goes
to the support ticket from step 7 — which is why the written
confirmation matters.

## Option B: shut the project down

Do Option A's steps **1, 2, 4, 5, 6, 7, 8, 9** — pause and set retention to 1 day, drain, delete the namespace, the Billing checks, delete the account, the ticket, remove the cloud profile, the day-90 card check — skipping step 3 (there is no switch back; for Option B, step 4's "next day" is the day after the step-2 drain, since step 3 is skipped — and step 4's gate clause, the first post-return scheduled local edition, is Option A's proof and does not apply). Then, locally:

- Unload the LaunchAgents so nothing restarts at login:

  ```sh
  launchctl unload ~/Library/LaunchAgents/com.newsroom.worker.plist
  launchctl unload ~/Library/LaunchAgents/com.newsroom.temporal-server.plist
  launchctl unload ~/Library/LaunchAgents/com.newsroom.ollama-nocloud.plist
  ```

- Add a README note that the project is archived. The editions and the
  SQLite database in `.data/` are files on the Mac; archiving the repo
  does not delete them — keep or remove them as a separate, deliberate
  choice.

## Exit-day checklist (mirrors plan Step 9, Verify)

- [ ] The Cloud account is deleted at least 10 days before the credit
      expires.
- [ ] Temporal support has confirmed the closure in writing.
- [ ] Option A: local editions are running daily again. Option B:
      everything is stopped cleanly.

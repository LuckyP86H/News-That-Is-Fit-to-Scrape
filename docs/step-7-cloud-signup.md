# Step 7 signup day: Temporal Cloud runbook (owner actions)

This is the ordered checklist for the day the owner signs up for Temporal
Cloud (plan-archive.md, Step 7). It was prepared ahead of time — with the
profile-resolution tests in `apps/worker/test/profile.test.ts` — so signup
day is execution, not design. **Nothing in this runbook has been done yet:**
no account exists, no cloud contact has been made, and the 90-day credit
clock has not started.

**Do not start this runbook until both gates hold** (plan Step 7, "Before
you start"):

1. Step 6 has run unattended for at least two mornings on the owner's Mac
   (the LaunchAgents from `ops/launchd/` installed, editions produced with
   nobody touching the Mac). The 90-day clock starts at sign-up, so the
   local setup must already be proven.
2. The owner has explicitly approved signing up, because it puts a card on
   file (plan Section 6, rule 4).

## What already works, and why signup day needs no code

Every Temporal call site — the worker, the console, `start-edition`,
`schedule:upsert` — connects through `loadClientConnectConfig()` from
`@temporalio/envconfig`. It reads the profile named by `TEMPORAL_PROFILE`
from Temporal's own config file (on macOS:
`~/Library/Application Support/temporalio/temporal.toml`, outside this
repo). A `cloud` profile with the right address, namespace, API key and TLS
is therefore all the cutover takes; the scripts already default to
`TEMPORAL_PROFILE=local` only when the variable is unset, so exporting
`cloud` wins everywhere. The profile tests pin both shapes, and the exact
`temporal config set` commands below were rehearsed locally against a
throwaway config file and resolved through the repo's own SDK path.

## Day 0, in order

### 1. Sign up and set the reminders

- Sign up at temporal.io on the self-serve Developer plan: no base fee,
  a $150 credit that expires after 90 days, a credit card required (not
  charged in the first 90 days while credit remains).
- Immediately set calendar reminders for days **60, 75, 80, 85 and 90**
  (the Step 9 decision and exit happen by day 80).

### 2. Create the namespace

In the Cloud UI, create a namespace with:

- Name: `newsroom` (in the nearest region). The UI then assigns the values
  used below: namespace ID `newsroom.<account-id>` and endpoint
  `newsroom.<account-id>.tmprl.cloud:7233`, where `<account-id>` is the
  account segment the UI shows — copy both verbatim from the UI.
- **API-key authentication allowed** (a namespace setting — enable it).
- Retention: **7 days**.
- Deletion protection: **off**.

### 3. Create the API key

- In the Cloud UI: profile → API keys → create. Set its expiry to fall on
  or before **day 85**, so it stops working on its own before the credit
  ends. Save the key immediately — it is shown only once.
- The plan's CLI alternative (`temporal cloud apikey create-for-me`) does
  **not** exist in the pinned Temporal CLI 1.10.1 — it has no `cloud`
  command group (checked locally). Use the UI, or treat a CLI upgrade as
  its own decision (plan Section 6: back up `.data/temporal.db` before
  upgrading the CLI).

### 4. Add the `cloud` profile (owner's Mac, profile file outside the repo)

With the values from steps 2–3 (the key goes into Temporal's profile file,
never into this repo — it is public):

```sh
temporal config set --profile cloud --prop address   --value newsroom.<account-id>.tmprl.cloud:7233
temporal config set --profile cloud --prop namespace --value newsroom.<account-id>
temporal config set --profile cloud --prop api_key   --value <the API key from step 3>
temporal config set --profile cloud --prop tls       --value true
```

Environment-variable alternative for the key (names only — the value stays
out of any file in the repo): `TEMPORAL_API_KEY` overrides the profile
file, as do `TEMPORAL_ADDRESS` and `TEMPORAL_NAMESPACE` for the other two
values. The profile tests pin this precedence.

### 5. Smoke-test the connection before cutting anything over

```sh
TEMPORAL_PROFILE=cloud temporal workflow list
```

Expect an empty list from the new namespace, not an error. (An auth or TLS
error here means the profile values are wrong — fix them before step 6.
This proves the worker's machine can authenticate to the namespace; it
does not yet prove an edition runs.)

### 6. Cut over

1. Pause the local schedule: `temporal schedule toggle --schedule-id daily-edition --pause`
   (with the local profile / dev server).
2. Let any edition in flight finish.
3. News desk (Step 10), if a `newsDeskWorkflow` run exists locally: it
   does not move with the schedule. Record its topics and state via
   `newsDeskQuery`, then terminate it locally; restart it on Cloud once
   the cloud worker is polling (next step), restoring the recorded topics
   if the watchlist should continue.
4. Point the worker and console at the cloud: set `TEMPORAL_PROFILE=cloud`
   in the installed worker LaunchAgent (`~/Library/LaunchAgents/com.newsroom.worker.plist`)
   and in the shell that runs the console, then reload the worker agent.
   The local dev-server LaunchAgent is not needed during the cloud window
   and can be unloaded.
5. Recreate the daily schedule in the cloud (the script is idempotent and
   profile-driven; schedules do not move between servers):

   ```sh
   TEMPORAL_PROFILE=cloud pnpm schedule:upsert
   ```

   Expect `Schedule daily-edition created: 06:30 America/Toronto daily,
   overlap SKIP, catch-up 12 hours`, with next-run times listed.
6. Run one manual edition against the cloud:

   ```sh
   TEMPORAL_PROFILE=cloud pnpm --filter @newsroom/worker start-edition
   ```

## First cloud run: what to check

- [ ] The manual edition completes and its file lands in `.data/published/`
      as usual (content still lives in the local SQLite database — only
      orchestration moved).
- [ ] The run is visible in the Cloud UI, and the worker shows as polling
      the `newsroom` and `llm` task queues in the `newsroom.<account-id>`
      namespace.
- [ ] The console works against the cloud with `TEMPORAL_PROFILE=cloud`:
      today's progress shows, and a manual approval-required run can be
      approved/rejected from it.
- [ ] If a news desk was running locally, it is running on Cloud again
      with its recorded topics restored (or deliberately left off).
- [ ] Three editions are produced through Cloud in total (plan Step 7
      verify), and the **local schedule stays paused**, so no edition is
      produced twice.
- [ ] Billing → Usage shows the namespace's cost, taken from the credit
      (Billing → Credits). Write down how many Actions one edition uses —
      that is the real cost model for the Step 9 stay-or-leave decision.

## Weekly guardrails while on Cloud

- Check Billing → Usage. Temporal Cloud has no budget alerts in the docs
  checked, so these checks are the alarm.
- Never create schedules more frequent than daily. No load testing.
- Delete scratch namespaces. Keep retention short.

## When the window ends

Plan Step 9, by day 80: move back to the local dev server (Option A —
switch `TEMPORAL_PROFILE` back to `local`, unpause/recreate the local
schedule with `pnpm schedule:upsert`, delete the namespace and the
account, get written confirmation of closure) or shut down (Option B).
Staying past the credit (Option C) needs the owner's approval of the
measured monthly cost.

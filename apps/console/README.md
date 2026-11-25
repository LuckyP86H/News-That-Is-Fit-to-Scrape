# Newsroom console

The local web console for the daily edition (plan Step 5). Scaffolded with
create-next-app (TypeScript, App Router, Tailwind; no ESLint — the root Biome
config covers it), then wired to Temporal and SQLite.

- `/` — today's edition: live stage and story progress from the workflow's
  `progressQuery` (polled every 3 s), with **Run now**, **Approve** and
  **Reject**. Approve/Reject are Temporal Updates (`executeUpdate`); a validator
  refusal (for example approving before the edition is awaiting approval) is
  shown verbatim as an error.
- `/editions/[date]` — one edition's draft or published stories, read from SQLite.

The Temporal client is created once per server process through
`loadClientConnectConfig()` (`lib/temporal.ts`), so `TEMPORAL_PROFILE` chooses
local vs Cloud with no code change. Query/update definitions come from
`@newsroom/core` contracts — the console never imports worker internals.

Run it (needs the Temporal dev server and the worker running):

```sh
temporal server start-dev
pnpm --filter @newsroom/worker start   # one terminal
pnpm --filter @newsroom/console dev    # another terminal: http://localhost:3000
```

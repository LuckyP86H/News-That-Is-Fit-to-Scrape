# News That Is Fit to Scrape

The foundation of an AI-first news site in English and Mandarin, built to learn [Temporal](https://temporal.io) hands-on.

> Originally a 2019 bootcamp assignment (Express, MongoDB, Cheerio, Handlebars). That code is preserved at the git tag `legacy-2019`.

## Phase One at a glance

![Phase One architecture overview: seven feeds flow into the tested Temporal activities and SQLite; the edition workflow, schedule, approval step, web UI and audio are not built yet](https://raw.githubusercontent.com/LuckyP86H/News-That-Is-Fit-to-Scrape/rebuild/typescript/docs/architecture-overview.svg)

*What Phase One built (green) and what it deliberately did not (dashed grey). The Cloudflare Worker is a placeholder — it is not the Temporal worker.*

![Animated tour: the architecture, the twelve plan steps with their statuses, and where PR #14 stands](https://raw.githubusercontent.com/LuckyP86H/News-That-Is-Fit-to-Scrape/rebuild/typescript/docs/phase-one-tour.gif)

*A short tour of the same ground: the architecture, the status of all twelve steps, and the PR #14 check state. Per-step diagrams live in [docs/plan/](docs/plan/).*

![Reader view: a sample daily edition — one story in English and Chinese, as a reader sees it](https://raw.githubusercontent.com/LuckyP86H/News-That-Is-Fit-to-Scrape/rebuild/typescript/docs/reader-view.gif)

*Reader view — sample edition assembled from the repo's real feed fixtures + mock-model summaries; the Web UI itself is not built yet (Step 4 / Phase Two).*

## Status: Phase One (foundation)

**Where it's heading:** every morning, collect AI news from RSS feeds, merge duplicate articles into stories, have an LLM write a short English and Chinese summary of each story, wait for approval, and publish the edition. Each step will run inside a durable Temporal workflow, so a crashed worker picks up where it stopped.

**What works today:**

- A TypeScript 7 workspace on Node 24, with type checks, lint, tests and CI.
- The building blocks of the newsroom, as tested Temporal activities:
  - fetch and parse 7 RSS/Atom feeds (6 English, 1 Chinese);
  - store articles in SQLite, once per article;
  - group articles about the same event into stories;
  - write a bilingual summary of a story with a local LLM, sending heartbeats while it generates;
  - render an edition as Markdown, JSON and RSS, and publish it at most once per date.
- A Temporal worker that hosts those activities, plus a placeholder `ping` workflow that proves the worker, bundler and client are wired up.

**Not built yet:** the workflow that runs a whole edition, the daily schedule, the approval step, the web UI, and audio. The roadmap is in [`plan.md`](plan.md).

**Known limits:** the local model sometimes states things the source doesn't say, and story grouping only compares headlines. Both are tracked in `plan.md`.

## Stack

TypeScript 7 · Node.js 24 (runs `.ts` directly) · pnpm 12 workspaces · Temporal TypeScript SDK 1.26 · Vercel AI SDK 7 · Ollama (`qwen3.5:9b`) · SQLite + Drizzle · Biome · Vitest

Everything runs locally at no cost: local LLM, local Temporal dev server, SQLite file.

| Package | Purpose |
| --- | --- |
| `packages/core` | Shared types, the source list, pure helpers (URL canonicalizing, story grouping, edition rendering), and the database schema (`@newsroom/core/db`) |
| `apps/worker` | Temporal activities, workflows and the worker process |

## Run it

Prerequisites: Node 24 (`nvm use`), pnpm 12, the [Temporal CLI](https://docs.temporal.io/cli), and [Ollama](https://ollama.com).

```sh
nvm use
pnpm install
pnpm check                     # typecheck + lint + tests (no network, no LLM needed)
```

Run the worker against a local Temporal server:

```sh
temporal server start-dev      # another terminal; Web UI at http://localhost:8233
temporal config set --profile local --prop address --value localhost:7233
pnpm --filter @newsroom/worker start
temporal workflow execute --type ping --task-queue newsroom --input '"hello"'
```

Check the activities against the real world (live feeds and the local model, about 20 seconds):

```sh
ollama create newsroom-qwen -f ops/ollama/Modelfile     # once
NEWSROOM_LIVE=1 pnpm exec vitest run apps/worker/test/live.test.ts --silent=false
```

It prints a two-story bilingual edition. The test writes to a temporary folder, not to your data.

## Good to know

- **Local data** lives in `.data/` (gitignored): the SQLite database and generated editions.
- **Database changes:** edit `packages/core/src/db/schema.ts`, then run `pnpm --filter @newsroom/core db:generate` to create a migration. Migrations apply automatically when the database is opened.
- **Workflow code is restricted.** Files under `apps/worker/src/workflows/` can't import Node APIs, the database or LLM libraries; Biome enforces this. Temporal replays workflow code, so side effects belong in activities.
- **Test feeds** in `apps/worker/test/fixtures/` are real feeds trimmed to three items each.

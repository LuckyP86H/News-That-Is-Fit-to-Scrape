# News That Is Fit to Scrape

A daily AI newsroom, rebuilt in 2026 to learn [Temporal](https://temporal.io) hands-on.

Every morning it collects AI news from RSS feeds, merges duplicate articles into stories, has a **local** LLM write a short English and Chinese summary of each story, waits for approval, and publishes the edition. Every step runs as a durable Temporal workflow, so a crashed worker picks up exactly where it stopped.

> Originally a 2019 bootcamp assignment (Express, MongoDB, Cheerio, Handlebars). The old code is preserved at the git tag `legacy-2019`.

## What this project is for

Learning Temporal by building something real: activities and retries, heartbeats for slow LLM calls, Schedules, Queries and Updates for an approval step, replay testing, patching, and moving between a local Temporal server and Temporal Cloud. The whole project runs at **zero cost**: local LLM (Ollama), local Temporal dev server, SQLite.

The full step-by-step plan is in [`plan.md`](plan.md).

## Stack

TypeScript 7 · Node.js 24 (runs `.ts` directly) · pnpm 12 workspaces · Temporal TypeScript SDK 1.26 · Biome · Vitest · Ollama (`qwen3.5:9b`) · Vercel AI SDK 7 · SQLite · Next.js 16 (console, coming in Step 5)

| Package | Purpose |
| --- | --- |
| `packages/core` | Shared types and contracts (safe to import from workflow code) |
| `apps/worker` | Temporal workflows, activities and the worker process |

## Run it

Prerequisites: Node 24 (`nvm use`), pnpm 12, the [Temporal CLI](https://docs.temporal.io/cli), and [Ollama](https://ollama.com).

```sh
nvm use
pnpm install
pnpm check                     # typecheck + lint + tests

temporal server start-dev      # another terminal; Web UI at http://localhost:8233
temporal config set --profile local --prop address --value localhost:7233
pnpm --filter @newsroom/worker start
temporal workflow execute --type ping --task-queue newsroom --input '"hello"'
```

The local LLM model is built once with `ollama create newsroom-qwen -f ops/ollama/Modelfile`.

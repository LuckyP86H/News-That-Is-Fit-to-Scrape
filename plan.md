# News-That-Is-Fit-to-Scrape: learn Temporal by building a daily AI newsroom

**Status:** revised plan, 2026-11-22. Nothing has been built yet. This replaces the earlier version that compared orchestrators.
**Goal:** learn Temporal quickly through one fun, hands-on project.
**Hard constraint:** the project costs $0, now and after any free period. Temporal Cloud is used only inside its free 90-day credit window, and Step 9 leaves Cloud before the credits run out.

Facts checked on 2026-11-22 are stated plainly. Assumptions and unverified items are marked **(verify in Step N)** or listed in Section 6.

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

**What it costs: $0.** Everything runs on your Mac: an Apple M3 with 24 GB of RAM and 195 GB free. The LLM runs locally in Ollama. Temporal runs on its free local dev server, except for at most 90 days on Temporal Cloud's $150 sign-up credit.

**Rough timeline (an estimate, with evenings as the unit):**

| When | Steps |
|---|---|
| Week 1 | Step 0 (prepare), Step 1 (Temporal basics + proving the toolchain works) |
| Week 2 | Step 2 (TypeScript workspace), Step 3 (newsroom activities) |
| Weeks 3–4 | Step 4 (workflow), Step 5 (approval + console), Step 6 (daily schedule) |
| Cloud day 0 (~week 5) | Step 7: sign up for Temporal Cloud and move the newsroom there |
| Cloud days 0–75 | Step 8 (change code safely on a live system); stretch goals if you like |
| By Cloud day 80 | Step 9: leave Cloud, back to the local dev server (or shut down) |
| After that | Step 10 (stretch, optional), Step 11 (retrospective) |

The core Temporal skills (Steps 1, 4–8) fit in about four weeks. The Cloud window then gives you two more months of running a live system before you leave.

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
| README demo GIFs | **VHS** (terminal recordings) + **Playwright + ffmpeg** (browser recordings), driven by one `pnpm gifs` script | Recorded from the real running system, so they can't drift from reality. Re-run after each feature step. VHS is MIT-licensed and scripts recordings as text "tapes". Playwright + ffmpeg is the pattern Burger-Logger already uses. All free. | ffmpeg and VHS aren't installed yet (Homebrew). Playwright downloads a browser on first run. The GIFs go into a public repo (see the README GIFs section). |

**Deliberately left out:**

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
10. **Decide what happens when nobody approves:** auto-publish after a timeout (recommended: 2 hours), or leave the edition as a draft.

---

## 3. Where things start (checked 2026-11-22)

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

`StorySummary` is a zod schema: `headlineEn`, `summaryEn` (at most 80 words), `headlineZh`, `summaryZh`, and `sourceUrls`. The Step 0 smoke test confirmed this streaming pattern with `ollama-ai-provider-v2`.

---

## 5. Steps

Each step has a goal, what to do, what to check before moving on, and what you learn. Work on a branch, in small commits.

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

**Step 2 results (run 2026-11-22, on branch `rebuild/typescript`, not yet committed):**

| Check | Result |
|---|---|
| Legacy app | Tagged `legacy-2019`, then removed. The 2019 repo had also **committed its whole `node_modules`** (3,347 files); those are removed too. |
| No JavaScript | `git ls-files` finds 0 `.js`/`.cjs`/`.mjs`/`.jsx`/`.handlebars` files |
| TypeScript | 7.0.2 at the root, in `packages/core` and in `apps/worker`, pinned once through pnpm's `catalog:` |
| `pnpm check` | Exits 0: typecheck, Biome, and Vitest (2 test files, 3 tests, including a real time-skipping workflow test) |
| Worker | The README quick-start runs the `ping` workflow against the local dev server and returns `pong: hello` |
| Workflow import guard | Biome's `noRestrictedImports` fails `node:fs`, `node:crypto`, database and worker imports inside `apps/worker/src/workflows/` |
| CI | `.github/workflows/ci.yml` is written. **Still open:** it can only go green after you commit and push the branch. |

Three adjustments, now in the repo:

- **Biome 2.6 also formats Markdown.** It rewrote every table in this file, so `*.md` is excluded from Biome.
- **Biome's own migration command turned the recommended rules off.** `biome migrate` replaced `"recommended": true` with `"preset": "none"`. It's set to `"preset": "recommended"` by hand, and verified to fire.
- **`packages/core` holds an `editionWorkflowId()` helper.** Step 4 uses it, with a validated `EditionDate` type and the list of edition stages.

**You learn:** TypeScript 7's new defaults, and Node's native TypeScript support. Mostly this step sets up a clean base.

### Step 3: Build the newsroom activities (2–3 evenings)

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

**You learn:** how to design activities: small, idempotent, with typed errors that decide what retries. This is the Celery task discipline, applied to Temporal.

### Step 4: The daily edition workflow, locally (2 evenings)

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

**Verify before moving on:**

- [ ] Today's edition exists in `.data/published/`, generated by the workflow. The Web UI shows the full history, including one deliberately broken feed and its retries.
- [ ] Workflow tests (a)–(c) and the replay test pass locally and in CI.
- [ ] `pnpm kill-test` passes.
- [ ] `docs/crash-and-resume.gif` and `docs/edition-history.gif` are recorded with `pnpm gifs` and shown in the README's "See it work" section. This step also installs ffmpeg and VHS and adds Playwright.

**You learn:** activity options, retries, non-retryable errors, heartbeats, task queues and worker concurrency, fan-out with partial failure, and replay testing. This is the heart of Temporal.

### Step 5: Talk to running workflows: progress, approval, console (2 evenings)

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

**You learn:** the difference between Queries, Signals and Updates; update validators; durable waiting with `condition`; and the client-side APIs.

### Step 6: Run it every morning, unattended and locally (1 evening, then 2 mornings)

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
- [ ] The backfilled run produced the *past* date's edition, not today's.
- [ ] After a reboot, the server and worker come back, and the schedule still exists.
- [ ] `docs/morning-schedule.gif` is recorded and in the README.

**You learn:** Schedules (overlap, catch-up, backfill); that server availability and worker availability are different things; persistence.

### Step 7: Move to Temporal Cloud (Cloud day 0 of 90)

**Goal:** the same newsroom running against a real Temporal Cloud namespace, with a fixed end date.
**Uses:** Temporal Cloud (Developer plan), `temporal cloud` CLI commands, a `cloud` profile in `@temporalio/envconfig`. **Needs:** Step 6.

**Before you start:** Step 6 has run unattended for at least two mornings. The 90-day credit clock starts when you sign up.

**Do, on day 0:**

1. **Sign up** at temporal.io. The self-serve Developer plan has no base fee and comes with a $150 credit that expires after 90 days. A credit card is required, and it isn't charged in the first 90 days while credit remains.
2. **Set calendar reminders straight away** for days 60, 75, 80, 85 and 90.
3. **Create a namespace** called `newsroom` in the nearest region.
   - Make sure it allows **API-key authentication**, which is a namespace setting.
   - Set its retention to 7 days, which keeps stored history small.
   - Leave deletion protection off.
4. **Create an API key** in the Cloud UI (profile → API keys), or with `temporal cloud login` and then `temporal cloud apikey create-for-me`.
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

### Step 9: Leave Cloud by day 80, or shut down

**Goal:** $0 after the trial, with no surprise charges.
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

- **On-demand "deep dive" agent.** A console button starts a `deepDiveWorkflow` built with Temporal's AI SDK plugin (`@temporalio/vercel-ai-sdk` 2.0, generally available). The model's calls automatically become activities, and its tools (fetch the article page, find related stories in SQLite) are activities too. Stream progress back with Queries or Updates. Teaches the durable-agent pattern Temporal is pushing in 2026.
- **Public edition.** `publishEdition` also pushes `editions/<date>.md` and the RSS feed to a `gh-pages` branch, served free by GitHub Pages. Short summaries plus links only.
- **Hacker News source.** Add a yes/no "is this about AI?" check as a cheap local LLM activity, for continuity with the 2019 scraper.
- **Audio edition.** Local text-to-speech as a long activity with heartbeats that resumes from its last progress.
- **News-desk entity workflow.** A long-lived workflow that receives Signals such as "watch topic X" and uses continue-as-new to keep its history small.
- **LLM traces.** Langfuse Cloud Hobby (free, no card) while you iterate on prompts.

### Step 11: Retrospective (one sitting)

- Write `LEARNING.md`: each mechanism you used, mapped to its Celery/RabbitMQ equivalent (Appendix A), plus one failure it would have prevented in your old Celery systems.
- List what transfers to Temporal use at work: patterns and judgment only. No code, data or accounts cross between the projects.
- Annotate the 17 November research files with the corrections in Appendix B.

---

## 6. Zero-cost rules, assumptions and open questions

**Zero-cost rules:**

1. Use only local LLMs: no `:cloud` Ollama models, and `OLLAMA_NO_CLOUD=1` set.
2. No paid APIs. If you ever fall back to OpenRouter, use only `:free` models without buying credits. That's capped at 50 requests a day, so editions would need to be under about 20 stories.
3. Temporal Cloud only after Step 6, with:
   - calendar reminders set on day 0;
   - an API key that expires by day 85;
   - short retention;
   - the account deleted by day 80;
   - written confirmation from support.
4. Never commit secrets to the public repo. Temporal's profile file lives outside it, `.env*` is gitignored, and CI needs no secrets.
5. GitHub Actions standard runners only: larger runners are billed even on public repos.
6. No new accounts that need a card, other than the Temporal Cloud trial.

**Assumptions:**

- Your Mac is on most mornings. If it isn't, catch-up runs the edition when it wakes, within 12 hours.
- A card on file for the 90-day Temporal Cloud trial is acceptable. You said it was.
- A daily edition of up to about 20 stories at local-LLM speed finishes in under an hour. The Step 0 measurement confirms or changes this.

**Open questions, and where they get answered:**

| Question | Answered in |
|---|---|
| Does `ollama-ai-provider-v2` support structured output, with thinking turned off? | **Answered in Step 0: yes**, for both `generateText` and `streamText` |
| Do TS 7, Node type stripping and the Temporal bundler work together? Can Vitest host Temporal's test environment? | **Answered in Step 1: yes to both.** No fallback needed. |
| What is the AI SDK 7 accessor for the final streamed object? | **Answered in Step 0:** `await result.output` |
| How should Next.js 16 externalize better-sqlite3 and the Temporal client? | Step 5, following Temporal's Next.js sample |
| What exactly is the schedule search attribute that gives the edition date, and how does the TypeScript SDK read it? | Step 6 |
| Are there more Chinese AI sources with working RSS feeds? | Step 3 |
| How do you remove the payment method? (Only the button name is documented.) | Step 9: the Billing Center, plus the support ticket |
| Does a future Temporal CLI upgrade keep the local SQLite file readable? | Before upgrading: let editions finish and back up `.data/temporal.db`. Schedules can be recreated by script. |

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

# Phase Four (draft): The surface and the sound — published editions and the podcast

**Status: DRAFT 3, APPROVED by the owner on 2026-11-25 — Decisions 1–6 as drafted. PRs #16, #17 and #18 merged on 2026-11-25, and the fold-in landed in `plan.md` via PR #21; `plan.md` is now the document of record and this file remains as the design record.**
The phase became committed scope when it was folded into `plan.md` by the route Section 8 prescribes: a one-sentence goal row, the revisit rows it touches, the phase drafted in Do/Verify format, owner approval (done), then a row in Section 1. Appendix C lists the fold-in edits. This draft and the reading-page prototype merged via PR #20.

**Approval record (2026-11-25, owner: "Approve as drafted"), to copy into Section 7.3 at fold-in:**

- **Decision 1:** Cloudflare Worker + R2 as the publishing surface, superseding the GitHub Pages row. Section 6 item: the R2 subscription, $1 budget alert, month to month.
- **Decision 2:** pages behind Access (Zero Trust Free), with `/pub/*` bypassed for public files and the token-checked feeds and audio. Section 6 item: the Zero Trust Free organization, $0.
- **Decision 3:** the `workers.dev` hostname.
- **Decision 4:** one bilingual episode a day, about 18 minutes, one narrator per language; two-host deferred.
- **Decision 5:** the TTS ladder: macOS voices → Chirp 3: HD → Gemini optional. Section 6 item: a Google Cloud billing account, created only at Step 14's switch, capped in code at 900,000 characters a month. Gemini stays a separate future approval.
- **Decision 6:** Steps 14–15 wait for two unattended mornings.
- **What approval does not do:** it signs up for nothing. Each account is created by the owner, in the dashboard, when its step arrives.

**What this phase is, in the one sentence Section 8 asks for:** every published edition appears the same morning on a private reading page that works on phones, tablets and desktops (and installs like an app on each), and as a bilingual podcast episode in the owner's podcast app — the "bilingual news+podcast app" the owner named as the destination on 2026-11-22.

**What it costs: expected $0 a month.** But three accounts need a payment method on file even at $0: Cloudflare R2, Cloudflare Zero Trust (for Access), and a Google Cloud billing account (for text-to-speech). The last two are *verified*; R2's is *viable* (Appendix B). Section 6 rule 4 treats a card on file as needing approval (the Temporal Cloud precedent), so each is its own approval, with its cap, in Decisions 1, 2 and 5. Approving this draft signs up for nothing.

**How evidence is labelled.** *Verified*: checked on 2026-11-25 against a primary source, the code, or by running it. *Viable*: strong secondary evidence or reasoning — confirm in the step named. *Uncertain*: evidence conflicts or is missing. *Estimate*: arithmetic from stated inputs. What this review checked, and what it changed, is in Appendix D.

---

## Why this phase, and what it changes in the existing plan

Three things in the current plan point here:

- Section 8's goal table carries the row **"Bilingual podcast edition of the daily brief (script derived from the same edition; EN+ZH)"**, state "Proposed, awaiting owner approval to draft as a phase after Step 4." The owner approved the drafting on 2026-11-25, combined with a publishing surface, because the podcast's audio files and feed need somewhere to live.
- Section 8's candidates include **"A public site"** and **"An audio edition (Step 10)"**. This phase takes both, but reframes "public" as **published but private** (Decision 2): the brief is personal, the summaries are the local model's work, and Section 0.4 records that model's faithfulness defects. A login-gated page for one reader is the honest version of the goal today.
- The Cloudflare Worker `news-that-is-fit-to-scrape` has been a placeholder since the takeover review: no Worker code, no wrangler config, and its Workers Builds check fails on every head. **Owner decision, 2026-11-25: don't disconnect it or touch the dashboard to clear the check. Give the Worker a real job.** The check goes green when Step 12 lands, once the conditions in Step 12 items 1–2 are met.

**Why Cloudflare rather than GitHub Pages** *(viable)*: GitHub Pages on a free plan serves a public repo's site to everyone (access control needs GitHub Enterprise Cloud), and daily MP3s don't belong in git. A private reading page plus a growing audio archive needs object storage outside the repo and a gate in front of it. R2 plus one Worker separates content (uploaded each morning by the Mac) from code (deployed by Workers Builds when a PR merges).

**What this phase supersedes (recorded in Section 7.3 when it folds in):**

- Section 2.1's "Public edition (optional): GitHub Pages" row and Step 10's "Public edition" stretch bullet. Section 2.1's Worker row already reserves the Worker "for a possible future public surface, if GitHub Pages isn't the choice." This phase is that choice. Step 10's bullet is annotated "superseded by Phase Four"; Step 10's other stretches are untouched.
- Step 10's "Audio edition" stretch bullet ("Local text-to-speech as a long activity with heartbeats that resumes from its last progress") is absorbed into Step 14, which builds exactly that, first on a local voice.

**Before Step 10, a sequencing note.** The owner is about to do Steps 8–10. If this phase is likely to be approved, skip Step 10's "Public edition" and "Audio edition" bullets for now: the first builds a GitHub Pages surface this phase replaces, and the second is Step 14's first half. The other Step 10 stretches don't conflict.

**Placement and numbering.** Steps are one continuous sequence, so the phase takes **Steps 12–15**, listed in Section 1 as **Phase Four (proposed): Steps 12–15 (the surface and the sound)**, after Phase Three. Numbers are identities, not an execution order: Steps 12–13 can be built before Steps 7–11 finish (see Dependencies). Step 11's retrospective is unchanged. Each new step gets an entry in `scripts/plan-diagrams.ts` and a regenerated `docs/plan/step-NN.svg` when it folds in.

**Section 8 "decisions to revisit" rows this phase touches** (Section 8 asks for this list):

| If the goal involves… | How this phase answers it |
|---|---|
| A public site with readers | Hosting: a Cloudflare Worker serving files from R2 (Step 12). This replaces the row's "hosting for Next.js" premise: the Next.js console stays local by design, and what gets hosted is exported static files. Copyright: unchanged — short summaries and links only. License: unchanged (MIT covers the code). Uptime: reading never depends on the Mac being awake; only the morning export does, and it retries. Hosted-LLM quality: not used; the local model still writes the summaries. |
| Many users, or accounts | One reader (plus anyone the owner adds). Cloudflare Access with an email one-time PIN (Decision 2): no user database, no sign-up, nothing to operate. SQLite stays on the Mac; the surface serves exported files, never the database. |
| Audio | Text-to-speech: a free-first ladder (Step 14, Appendix A). Long-running activities with heartbeats: Step 14's synthesis activity resumes from its heartbeat details, inside a child workflow. |
| Mandarin as a first-class language | Presentation: English and Chinese side by side on wide screens, stacked on phones, with a language switch; Chinese text marked `lang="zh-Hans"` so every device picks Chinese glyphs (Step 13). Audio: a native Mandarin voice is a hard requirement, and the audition tests English brand names inside Chinese sentences (Step 14). **Not answered here:** Chinese-specific checks on summaries, and more Chinese sources. Summaries are published as they are, to a gated audience, with a script that invents nothing; the fix stays where the plan put it (Step 8's self-check or Section 7.2's rank-1 experiment). |

**Dependencies, stated plainly.**

- **Building can start** now that the owner has approved this phase and PRs #16 and #17 have merged (2026-11-25) (Step 12 extends the workflow after `publishEdition`; it shouldn't be built on a moving Step 5/6 stack). It builds and verifies against editions already published locally.
- **Folding this draft into `plan.md`** is done: #16, #17 and #18 all edited `plan.md` and merged on 2026-11-25; the fold-in landed via PR #21, on a fresh branch from `master`.
- **Daily use** depends on what was already true: the merge chain (#16 → #17 → #18), the three LaunchAgents installed on the owner's Mac, and Step 6 running unattended for two mornings. Until then, exports run by hand against existing editions.
- **No dependency on Step 7 (Temporal Cloud).** Everything runs on the local dev server. If the Cloud window happens later, only the worker's profile changes. On Cloud, activities (and, per Temporal's pricing, heartbeats *(viable)*) are billed Actions; Step 14 keeps the count small (one long activity, with SDK-throttled heartbeats).
- **Step 8 first is the natural order.** Step 12 changes a live workflow with `patched()`, and Step 14 adds a child workflow; Step 8 teaches both. If Step 12 lands before Step 8, Step 12 introduces `patched()` itself.
- **The podcast steps keep decision #11's gate.** Decision #11 (Section 2.3) parks the podcast "until v1 is in daily use," and Section 7.1 says the podcast is "deliberately not in v1." Steps 12–13 may be built once the merge chain lands; **Steps 14–15 start after the two unattended mornings**, unless the owner waives the gate (Decision 6). The plan never defines "daily use"; reading it as Step 6's own bar (two unattended mornings, the prerequisite Step 7 also uses) is this draft's inference, and Decision 6 asks the owner to confirm it.

---

## The shape of it

```mermaid
flowchart LR
  subgraph Mac["Owner's Mac (unchanged: Temporal, SQLite, Ollama)"]
    WF["dailyEditionWorkflow<br/>… publishEdition"] --> EX["exportEdition<br/>(Step 12)"]
    WF -. "child, Step 14" .-> EP["episodeWorkflow<br/>script → synthesize → exportEpisode"]
  end
  EX -- "S3 API, bucket-scoped token" --> R2[("R2 bucket<br/>newsroom-editions")]
  EP -- "S3 API" --> R2
  R2 -- "binding" --> W["Worker on workers.dev<br/>(apps/site)"]
  W -- "pages: behind Access (email PIN)" --> B["Phone · tablet · desktop<br/>browser or installed app"]
  W -- "/pub/TOKEN/… feeds + MP3 (Range)" --> P["Podcast app"]
```

The Worker never renders anything: the Mac writes finished files, the Worker serves them. Pages sit behind Cloudflare Access. One path prefix, `/pub/`, bypasses Access: under it, the Worker serves public static files (icons, the web app manifest, podcast artwork) and, behind an unguessable token it checks itself, the feeds and the audio.

---

## Step 12: Give the Worker a job — editions on Cloudflare (2 evenings)

**Goal:** a published edition is on the web, behind a login, minutes after it publishes locally — and the Workers Builds check is green for the first time.
**Uses:** Cloudflare Workers (free plan), R2, Cloudflare Access, `wrangler` (pinned), `@aws-sdk/client-s3`, `jose`, Temporal `patched()`. **Needs:** PRs #16 and #17 merged; owner approval of Decisions 1–3; the owner's dashboard setup (item 1).

**Do:**

1. **Owner setup, in the dashboard (about 20 minutes; agents don't enter the dashboard).** The step writes this checklist into its results:
   - enable R2 through its checkout flow *(verified: R2 "Get started")*, which asks for a payment method *(viable)*; $0 within the free tier. Create the bucket `newsroom-editions`, and create an R2 API token scoped to that one bucket with object read and write;
   - create the Zero Trust organization on the **Free** plan (onboarding asks for payment details even on the Free plan, "but you will not be charged" *(verified: Cloudflare One setup docs)*);
   - set an account budget alert at $1. Cloudflare's hard spending limits cover only Workers and Durable Objects; R2 gets an alert *(verified: Billing FAQ)*.
2. **The Worker, `apps/site`.** A new workspace package with one entry file, `apps/site/src/index.ts`.
   - **Config where the existing build can find it.** Put `wrangler.jsonc` at the repo root, with `main` pointing at `apps/site/src/index.ts`. Workers Builds runs from the repo root unless the dashboard says otherwise, so the existing connection needs no dashboard change *(verified: Workers Builds configuration; confirm the root directory in the first build log)*. Also set `name: "news-that-is-fit-to-scrape"`, the R2 binding `EDITIONS`, `workers_dev: true`, `preview_urls: false`, and `keep_vars: true`, so the variables set in item 6 survive deploys *(viable)*. Pin `wrangler` in the root `package.json`: Workers Builds uses the version found there. The build image runs Node 24 from `.nvmrc` and pnpm 12.18 through Corepack from `packageManager` *(verified: build image docs)*.
   - **Why `preview_urls: false`.** Non-production branches upload versions, and version URLs are public when enabled *(verified: Version URLs docs)*. They would read the same bucket.
   - **What it serves.** `GET` and `HEAD` for R2 objects:
     - **behind Access:**
       - `/` maps to `index.html`, and `/editions/<date>/` maps to `editions/<date>/index.html`;
       - other paths map to keys of the same name: the JSON files and the hashed assets under `/assets/`;
       - `/audio/*`, for the web player, so no page ever carries the podcast token;
     - **outside Access:**
       - `/pub/static/*` (no token);
       - `/pub/<token>/feeds/*` and `/pub/<token>/audio/*`, with the token checked in constant time against the secret `PODCAST_TOKEN`. The token route serves only those two prefixes, so it can never expose a gated page.
   - **Byte ranges and conditional requests.** Pass the request headers to `EDITIONS.get(key, { range, onlyIf })`, which accepts them directly *(verified: R2 Workers API)*. Answer `206` with `Content-Range`, `304`, `412` or `416` as appropriate, always send `Accept-Ranges: bytes`, and answer `HEAD` with `Content-Length`. iOS Safari and podcast apps rely on ranges for audio. Workers static assets would answer a range request with a full `200` *(verified: static-assets limitations)* — one more reason the audio lives in R2.
   - **Headers.**
     - `Cache-Control`: pages, feeds and JSON get `no-cache` (revalidated by ETag, so a repeat visit costs a `304`); hashed assets and MP3s get `public, max-age=31536000, immutable`.
     - A strict `Content-Security-Policy`: `default-src 'self'`, no inline script, `frame-ancestors 'none'`.
     - `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow` on everything.
   - **Fail closed.** Outside `/pub/`, the Worker validates the Access JWT (`Cf-Access-Jwt-Assertion`) with `jose`, as Cloudflare's docs recommend *(verified: one-click Access changelog)*. Missing or invalid means `403`. So no ordering of "deploy" and "enable Access" can leak a page.
   - **No rendering, no database, no per-request computation** beyond headers and the token check. The free plan's 10 ms CPU limit is ample.
3. **The export, `exportEdition({ editionDate })`,** in `apps/worker`, with the page templates as pure functions in `packages/core` (unit-tested).
   - **Refuses unless `editions.status` is exactly `'published'`.** This check is load-bearing: a rejected edition's row reads `'rejected'` — `markEditionRejected` has written it, with the reason, since Step 5's fix round 2 (PR #16) — and a run that never reached a decision leaves its row at `'draft'`. Neither passes an exact-`'published'` test; "not draft" would leak rejected work, and "latest" would leak both. The workflow's reject path returns before `publishEdition`, so export isn't even reached on a rejection; the status check is a second lock on the same door. A refusal is non-retryable (`EditionNotPublished`). *(Post-merge correction, 2026-11-25, following Lily's review of PR #20: Draft 3's text said a rejected row "stays `draft` forever, because nothing writes `rejected`" — true when the draft was written, stale once PR #16 merged. The rule is unchanged; the rationale is corrected. The same correction is folded into `plan.md` by PR #21.)*
   - **Renders** the edition page (plain and correct in this step; Step 13 restyles the templates, not the pipeline), `editions/<date>.json`, and the archive index (`index.html`, `index.json`) regenerated from all published dates.
   - **Rendering is safe.** It HTML-escapes every interpolated field, because feed text and model output are untrusted. It emits links only for `http:` and `https:` URLs: today's `canonicalizeUrl` passes `javascript:` and `data:` URLs through unchanged *(verified locally)*. React protects the console; a static export has no such guard.
   - **Rendering is deterministic.** The same inputs give the same bytes: no wall-clock times in output, and stable ordering. So re-exports are byte-identical.
   - **Uploads** with the S3 API through `@aws-sdk/client-s3` (the official SDK; Cloudflare's R2 docs use it), as plain PUTs to fixed keys. The edition's objects go first and the index last, so the index never links to a missing page.
   - **Credentials** come from a secrets file outside the repo, `~/Library/Application Support/newsroom/secrets.env` (mode 600), loaded with Node's built-in `process.loadEnvFile()`. The worker runs under a LaunchAgent that reads no shell profile, so the file path is explicit. This is decision #8's pattern.
4. **Wire it into the workflow durably.**
   - After `publishEdition`, inside `if (patched('export-edition'))`, call `exportEdition` on the `newsroom` queue with bounded retries (about 10 s initial backoff, ×2, 6 attempts).
   - Catch its failure: the result gains `exportStatus: 'exported' | 'failed'`. Publishing is never undone or blocked.
   - **Why `patched()`.** The Step 4 replay test in CI replays a history that ends `publishEdition` → completed. An unconditional new activity there is a nondeterminism error — in that test, and when anyone queries an old, closed run. `patched()` keeps old histories replaying identically *(viable: Temporal's replay rules applied to the committed fixture)*.
   - Record a new replay fixture from a run with the export.
   - Add a manual `pnpm export:edition <date>` that runs the same activity code, for backfills and for runs where the export gave up.
5. **Backfill.** Run the manual export for every already-published date, so the archive opens with the full history.
6. **Gate it (owner, dashboard).** The checklist goes in the results:
   - **Enable Access.** Worker → Settings → Domains & Routes: **Enable Cloudflare Access** for `workers.dev` and for Preview URLs (the one-click feature, available since 2025-10-03 *(verified)*).
   - **Policy and login.** Allow the owner's email, plus Lily's if Lily wants the link (the owner's call; no plan change). Login method: one-time PIN. Session duration: one month, so the daily read doesn't start with a PIN email *(viable: check the options list)*.
   - **The bypass.** Add a second, path-scoped Access application for `<host>/pub/*` with a **Bypass** policy (Include: Everyone). This is Cloudflare's documented pattern for endpoints that must stay public *(verified: Common Policies; confirm it applies to a `workers.dev` host in this step)*.
   - **Worker variables and secret.** Set the variables `TEAM_DOMAIN` and `POLICY_AUD` for the JWT check, and the secret `PODCAST_TOKEN` (Step 15 uses it; set it now so `/pub/<token>` fails closed until then).

**Verify before moving on:**

- [ ] The Workers Builds check on this step's PR is **green**. The build log shows Node 24, pnpm 12.18 and the pinned wrangler; production deploys when the PR merges (if the connection's production branch is `master`). If installing the whole workspace in the build image fails or crawls, the fallback is the `SKIP_DEPENDENCY_INSTALL` build variable plus a filtered install (a dashboard build setting, the owner's call).
- [ ] In a private browser window, `/` shows the Access login, and after the PIN the edition renders. `curl -sI` on `/` returns a redirect to the Access login, and on `/pub/static/robots.txt` returns `200`.
- [ ] Unit tests: the Worker returns `403` without a valid JWT (pages, JSON and `/audio/` alike), `404` for a wrong token, `206` with the right `Content-Range` for `Range: bytes=0-99`, and `304` for a matching `If-None-Match`.
- [ ] **Durable path:** kill the worker after `publishEdition` completes and before `exportEdition` finishes. Restart it: the same workflow finishes the export by itself, with no manual step, and the history shows it. Then run `pnpm export:edition <date>`: the downloaded objects are byte-identical (SHA-256), and the index lists each date once.
- [ ] An edition run with `approval: 'required'` and **rejected** produces no page, no JSON and no index entry, and its row reading `rejected` in SQLite, with the reason recorded, is confirmed by hand.
- [ ] The Step 4 replay test passes with the patched workflow, and the new fixture passes too.
- [ ] Hostile input renders inert: a test item whose link is `javascript:alert(1)` shows as plain text, and a summary containing `<script>` shows escaped.
- [ ] `docs/published-edition.gif` is recorded (phone-width viewport), added as a row in `plan.md`'s Section 5 GIF table, and embedded in the README's "See it work" section.

**You learn:** patching a live workflow; that "publish" now means two idempotent steps, each safe to retry and neither able to corrupt the other; and the difference between a deployment placeholder and a deployment.

---

## Step 13: A reading page worth opening — every device, every theme (2–3 evenings)

**Goal:** a modern, simple bilingual reading page you want to open with coffee. It works at any window size on phones, tablets and desktops, installs like an app on each, and offers light, dark and paper themes.
**Uses:** the Step 12 templates, plain HTML and CSS, two tiny scripts, a web app manifest. No framework, no webfonts, no build step. **Needs:** Step 12.
**Design reference:** `news-reading-page-prototype.html`, a working prototype delivered with this review. It sits outside the repo, next to the original draft, with a 2½-minute sample episode read by the free macOS voices; a private copy for checking on a real phone and tablet is at https://claude.ai/artifact/NkcWtK9NC27E3UbVsJZM1D (owner only). It was checked at widths from 320 to 1440 px, across Light, Dark and Paper and all three language modes, though not every combination (Appendix D). This step ports its CSS and markup into the export templates.

The console's reader page (`/editions/[date]`) was built as an operator's view: correct, plain and finished. It stays the ops and approval tool. The published page is the product.

**Do:**

1. **One fluid layout, no device detection.**
   - Phones get one column.
   - When the story list is at least about 56rem wide, each story shows English and Chinese **side by side** — read the English, check the Chinese right next to it. This is a container query, not a device check, so a narrow desktop window gets the phone layout and an iPad in landscape gets the parallel one.
   - The column is capped near 76rem, with a comfortable line length in each language.
   - The header with the language and theme controls stays pinned on tablets and desktops. On phones it scrolls away, because the prototype showed a pinned two-row header covering headlines and taking about 110 px of a 812 px screen.
   - Type is fluid with `clamp()`: a 17–19 px base.
   - Safe-area insets apply in the installed app.
   - No horizontal scroll from 320 px up, and the page still reflows at 200% zoom.
2. **Typography.**
   - System font stacks.
   - Han falls back through `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC"`.
   - Chinese blocks carry `lang="zh-Hans"` and English blocks `lang="en"`, so phones, Windows and Linux all pick Chinese (not Japanese) glyphs, and screen readers switch voices.
   - Line height is about 1.6 for English and 1.8 for Chinese.
   - Dates and durations use tabular figures.
   - `text-autospace` adds Han–Latin spacing where the browser supports it.
3. **Language modes:** EN+中文 (both, the default, and what renders without JavaScript), EN, or 中文, as a segmented control. The choice is remembered (`localStorage`, wrapped in try/catch), and `?lang=` overrides it for shared links.
4. **Themes: Auto (follows the system), Light, Dark, Paper.**
   - Each theme is a designed token set, not an inversion, with body text, muted text, links and the vocabulary card all at WCAG AA contrast or better.
   - `color-scheme` is set per theme, so scrollbars and form controls match, and the `theme-color` meta follows the theme, so the phone's browser bar matches.
   - The choice is remembered and applied by a tiny blocking script in `<head>` before first paint, so there's no flash of the wrong theme. It's an external file, because the CSP allows no inline script.
   - `prefers-contrast: more` strengthens ink and borders, and `prefers-reduced-motion` removes transitions. The contrast override must out-rank every theme block in CSS specificity; the prototype's first version got this wrong.
5. **The story block.**
   - A story number and the English headline (the headline of record).
   - The English summary, and the Chinese headline and summary in a quieter register.
   - Vocabulary as small cards: the term in bold, its English definition, and its Chinese gloss. This is v1's one learning feature, so it should look like the lesson it is.
   - Sources as links.
6. **Front page and archive.**
   - Today's edition comes first: its date in both languages, the story count, and "Unavailable today:" with source **names** (the console shows raw source IDs).
   - Past editions follow, newest first.
   - Every edition page links to the previous and next day.
   - Dates show the weekday and use America/Toronto time, never raw ISO strings.
7. **Installable as an app (a web app manifest, no app store).**
   - **The manifest:** name, short name, 192 and 512 px icons plus a maskable icon, `display: standalone`, theme and background colors, and `start_url` and `scope` both set to `/` explicitly. The manifest, the icons and the `apple-touch-icon` live under `/pub/static/`, outside Access, because browsers fetch manifests *without* cookies unless told otherwise *(verified: MDN)* and the OS fetches icons on its own.
   - **Where it installs:** iPhone and iPad (Safari → Share → Add to Home Screen), Android (Chrome → Install app), macOS (Safari → Add to Dock, or Chrome → Install), and Windows (Edge or Chrome → Install).
   - **No service worker in this step.** That keeps Access out of cached responses; offline reading is a later option.
8. **Accessibility:** landmarks and a skip link, visible focus rings, touch targets of at least 44 px, controls labelled in both languages, `aria-pressed` on the toggles, and a sensible reading order in every mode.
9. **The reading RSS feed, on the token path.** Feed readers can't complete an email-PIN login, any more than podcast apps can, so the feed lives at `/pub/<token>/feeds/reading.xml`. It's built at export time with **feedsmith** (chosen in Section 2.1 partly for this): one cumulative feed, one item per published edition, a stable GUID per date, `lastBuildDate` equal to the newest edition's publish time (deterministic), and short summaries plus a link to the gated page. The existing per-edition RSS from `renderEdition` stays a draft artifact (its link is hardcoded to the repo, with no GUIDs or dates *(verified)*).
10. **Performance budget:** at most 60 KB of HTML, CSS and JavaScript per page (uncompressed), and zero third-party requests. Target Lighthouse mobile scores of 95 or more for performance and accessibility.

**Verify before moving on (device matrix):**

- [ ] **Phones:** iPhone Safari (about 390 px) and Android Chrome (360–412 px) — one real phone at least, the rest emulated.
- [ ] **Tablets:** iPad portrait (768–820 px) and landscape (1024 px and up), plus a split-view narrow window.
- [ ] **Desktops:** 1280, 1440 and 1920 px windows, a narrow window of about 500 px, and 200% zoom.
- [ ] Every case above in Light, Dark and Paper × Both, EN and 中文: no horizontal scroll, no clipped Han, and AA contrast (automated check).
- [ ] **Installed:** on iPhone, iPad, Android and macOS the app opens standalone with the right icon and name. The Access login completes inside the installed app and survives a relaunch the next day. *(Uncertain on iOS: home-screen apps keep their own cookie store. If the login loops, record it; the fallback is reading in Safari.)*
- [ ] With JavaScript off, Both mode is complete and the toggles are hidden.
- [ ] The reading feed validates and opens in a real feed reader.
- [ ] `docs/reading-page.gif` is recorded (phone and desktop, light and dark) and added like Step 12's.

**You learn:** that in this project the presentation layer is a rendering of stored facts, so design work is safe to redo — and that container queries, a manifest and three token sets cover phones, tablets and desktops without a framework.

---

## Step 14: The podcast — script, voices, audio (2–3 evenings)

**Goal:** one bilingual episode per published edition, generated by Temporal, resumable when (not if) something interrupts it — and $0, with the cap enforced in code.
**Uses:** a text-to-speech provider behind one module, ffmpeg, a Temporal child workflow, heartbeats. **Needs:** Step 12, and the decision-#11 gate (Decision 6) or the owner's waiver. Decision 5's Google account is needed only at item 3's switch. Step 13 isn't a dependency: audio doesn't wait for pretty pages.

**Do:**

1. **Free first: build everything on a local voice.**
   - One module, `apps/worker/src/tts/`, with three providers behind one interface:
     - `fake`, for tests and CI: deterministic silent audio;
     - `macos-say`, for development and as the $0 fallback. Its voices Samantha (en_US) and Tingting (zh_CN) are already on this Mac, and they rendered a 150-second, three-story sample in 9.5 s, about 16 times faster than real time *(verified)*. Quality is below neural cloud voices;
     - `google-chirp3hd`, for production after Decision 5.
   - The whole step — script, synthesis, resume, export, feed — is built and verified on `macos-say` with no account and no card.
2. **The script is assembled, not written.**
   - `buildEpisodeScript({ editionDate })` builds the script deterministically from the stored edition. It uses the same headlines and summaries the reader sees, with no model call and no new facts. A summary defect skimmed past on a page sounds like authority when spoken, so the script invents nothing.
   - **The rules:**
     - an intro: the date, the story count and the top 3 headlines in English;
     - per story: the English headline and summary in the English voice, then the Chinese headline and summary in the Mandarin voice;
     - a vocabulary spotlight: five terms, each the first term of one of the top five stories, de-duplicated without regard to case, spoken as the term, its English definition and its Chinese gloss;
     - a one-line outro.
   - **Storage:** a list of segments `{ index, language, text, chapter? }`, keyed on (edition date, script version), the way summaries key on (story, prompt version).
   - **Size limit:** every segment stays under 4,500 UTF-8 bytes, because Cloud TTS caps a request at 5,000 bytes *(verified: quotas page)* and a Chinese character is 3 bytes.
   - **Expected size** *(estimate, from summaries measured on 2026-11-25; Appendix A)*: typically about 7,800 English and 2,400 Chinese characters, roughly **18 minutes**; at worst about 11,900 and 3,700, roughly **28 minutes**. Both lean long: the sample episode ran faster than the assumed speaking rates.
3. **Audition, then switch (one sitting, owner present).** Use one three-minute sample script: two stories, one with English brand names inside the Chinese text, and one vocabulary block.
   - **Listen to:** the macOS voices (already rendered by item 1); Google Chirp 3: HD and Azure Neural through their public web demos, so neither needs an account *(viable: confirm the demos offer these voices)*; and Kokoro locally, if wanted.
   - **Judge:**
     - Mandarin naturalness;
     - how English names inside Chinese sentences sound. The v2 prompt keeps brand and product names in English, so nearly every Chinese segment contains some *(verified: prompt text)*. Chirp 3: HD supports custom pronunciations for stubborn names (its docs don't list `cmn-CN` among the exceptions *(viable)*);
     - English clarity at 1× and 1.25×;
     - fatigue over three minutes.
   - **Voices:** with Chirp 3: HD the same voice name exists across locales (`en-US-Chirp3-HD-<voice>`, `cmn-CN-Chirp3-HD-<voice>`), so one bilingual host is possible. Confirm against the live voice list *(viable)*.
   - **The pick and the switch:** the pick and its reason go into Section 7.3. Then Decision 5's account is created and the production provider is switched by configuration. **Default if the owner skips the audition: Chirp 3: HD.**
4. **Synthesis: one long, heartbeating activity in a child workflow.**
   - **How it starts.** After the export — whether or not the export succeeded, since the episode's own upload retries separately — `dailyEditionWorkflow` starts `episodeWorkflow({ editionDate })` as a child, inside `patched('episode')`. It does so only when its input carries `podcast: true` (`pnpm schedule:upsert` adds it when the gate opens), which keeps the gate explicit and replay-safe.
   - **Child options.**
     - Workflow ID `episode-<date>` and `parentClosePolicy: ParentClosePolicy.ABANDON`, so the edition workflow completes and the audio carries on.
     - `workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY`: a finished episode can't be regenerated by accident, and a failed one can be retried *(verified: SDK 1.26 names)*.
     - The parent treats "already started" as done.
   - **The child's activities:**
     - `buildEpisodeScript`, then `synthesizeEpisode` on its own task queue `audio`, one at a time (the `llm` queue precedent), then `exportEpisode`;
     - `synthesizeEpisode` options: a 60 s heartbeat timeout, a 2 h start-to-close timeout, retries with backoff, and non-retryable `TtsAuthFailed`, `TtsBudgetExceeded` and `FfmpegNotFound`.
   - **Resume and cache.**
     - It works segment by segment and heartbeats the last finished index. A retry reads `activityInfo().heartbeatDetails` and skips ahead.
     - Each finished segment is cached under `.data/audio-cache/`, keyed by a hash of (text, voice, model, script version), so even a full re-run pays only for what changed. The cache is pruned seven days after a successful export.
   - **The finished file.**
     - Segments are concatenated with ffmpeg and loudness-normalized to about −16 LUFS integrated with −1 dBTP peaks, the usual spoken-word podcast target *(viable)*.
     - The result is encoded as MP3 at 64 kbps mono, with ID3 chapter frames written from the segment times *(viable: confirm with `ffprobe -show_chapters`)*.
5. **ffmpeg, under launchd.**
   - **Install it.** ffmpeg is **not** installed on this Mac *(verified)*; install it with Homebrew in this step.
   - **Point to it absolutely.** The worker's LaunchAgent sets no `PATH` *(verified: `ops/launchd/com.newsroom.worker.plist`)*, so launchd's default path won't find `/opt/homebrew/bin/ffmpeg`. Set its absolute path as `NEWSROOM_FFMPEG` in the secrets file. A missing binary fails as `FfmpegNotFound`.
   - **CI.** CI uses the `fake` provider and installs ffmpeg; the audio tests fail there without it, and skip only on a developer's machine.
6. **A budget guard in code.**
   - Add a `tts_calls` table, like `llm_calls`: date, provider, voice, language, characters, milliseconds, ok.
   - Before every request to a paid provider, `synthesizeEpisode` sums this month's characters and refuses above the Decision 5 cap with `TtsBudgetExceeded` (non-retryable). The default cap is 900,000 characters, 90% of Chirp 3: HD's free allowance.
   - **This is what keeps the month at $0.** A billing alert only notifies *(verified: Google budgets don't cap spend)*. Google's opt-in spend-cap budget is a second line where it covers the service *(viable)*.
7. **`exportEpisode`.**
   - It uploads the MP3 under a versioned key (`audio/<date>-v<scriptVersion>.mp3`, immutable) and an `episodes/<date>.json` with the duration, byte size and chapters.
   - It regenerates the podcast feed (Step 15) and re-renders that day's edition page with the player block. An edition is readable while its audio is still generating, and the episode appears when it lands.
   - Audio failure never touches the text edition.
8. **Two-host is explicitly not this step.** Section 8 floats "possibly a two-host format." A dialogue needs a model call that rewrites facts into conversation — exactly where faithfulness defects multiply. It's a possible later experiment, gated on Step 8's faithfulness self-check. If it's ever unlocked, Gemini-TTS's multi-speaker mode is the matching tool (Appendix A). The launch shape is one narrator per language.

**Verify before moving on:**

- [ ] Kill the worker mid-synthesis, after at least three segments. On restart, the activity resumes from its heartbeat details and no finished segment is synthesized again (shown by cache timestamps, `tts_calls` rows and the Temporal history).
- [ ] An episode for a real edition plays end to end, and its duration falls in the estimate band for its character counts. A spot-listen confirms English segments in the English voice and Chinese in the Mandarin voice, with English names inside Chinese read acceptably.
- [ ] Re-running a date rebuilds a byte-identical MP3 from cached segments, and a second start of `episode-<date>` after success is refused as already started.
- [ ] A rejected edition produces no script, no audio and no episode metadata (Step 12's status rule).
- [ ] Switching the provider by configuration (local ↔ Google) synthesizes the sample without code changes.
- [ ] **Under the LaunchAgent, not a terminal:** a scheduled morning produces the episode. This is what catches the `PATH` and secrets problems.
- [ ] The budget guard, with the cap set to a tiny number in a test, refuses with `TtsBudgetExceeded` before any paid request is sent.
- [ ] Actual usage (characters per language, and cost: expected $0) is recorded in the results against Appendix A's estimate.
- [ ] `docs/podcast-episode.gif` is recorded (generation progress plus playback) and added like Step 12's.

**You learn:** child workflows and parent-close policies, a workflow ID as an idempotency key, resuming from heartbeat details, the timeout family (heartbeat versus start-to-close), non-retryable error types — and the discipline that a generated script may only rearrange stored facts, never add to them.

---

## Step 15: The episode feed and the player (1–2 evenings)

**Goal:** the owner subscribes once, in a podcast app on any device, and each morning's episode is simply there; the reading page plays the same episode in place.
**Uses:** feedsmith's podcast support (Section 2.1) and the R2 objects from Step 14. **Needs:** Step 14 (and Step 13, only for the player's styling).

**Do:**

1. **The podcast feed: `podcast.xml`,** one cumulative file at `/pub/<token>/feeds/podcast.xml`, regenerated at export time by feedsmith.
   - `<language>en</language>`. The element holds one code; "bilingual · 双语" goes in the title and description.
   - `itunes:explicit` set to false, and `itunes:image`: square PNG or JPG, 1400–3000 px, at `/pub/static/cover.png` *(verified: Apple's artwork guide; Apple also needs the art server to answer HEAD requests)*.
   - **`itunes:block` yes and `podcast:locked` yes**, so the private feed stays out of directories.
   - **One item per episode:**
     - a GUID equal to the edition date, which never changes;
     - the publish date, `itunes:duration`, and the enclosure: the versioned MP3 URL, its exact byte length taken from the R2 object, and `audio/mpeg`;
     - show notes: headlines in both languages and a link to the reading page;
     - chapters, as a Podcasting 2.0 `podcast:chapters` JSON file stored beside the MP3 (under `audio/`, so the token route serves it), and in the MP3's ID3 frames.
   - A re-exported episode updates its own item and never duplicates it.
2. **The feed and the audio are not behind Access — said plainly.**
   - **Why.** Podcast apps can't do an email-PIN login, so gating them would break subscription entirely. They use the `/pub/<token>/` path instead.
   - **What that means.** The reading pages are login-private. The feeds and audio are *obscurity-private*: anyone who has the link can listen, with no login and no record of who did. What limits the exposure is the content: short summaries and headlines, no article text, nothing personal beyond "someone reads AI news." One more party sees the link: podcast apps that poll feeds from their own servers learn the URL. Use an app that treats a feed added by URL as private (Apple Podcasts' "Follow a Show by URL" does not list it in its directory *(viable)*).
   - **Rotation.** The token isn't part of any R2 key. The Worker compares it with the secret `PODCAST_TOKEN`. Rotating means setting a new secret and re-exporting the feeds (their enclosure URLs embed the token). Old URLs `404` at once, and no audio is copied.
   - **The upgrade path,** if this ever needs to be stronger: a Worker-checked signed token per subscriber. It isn't built now (Decision 2).
3. **The player.**
   - Each edition page gains a player once its episode exists: a native `<audio controls preload="metadata">`, so opening the page doesn't download about 9 MB on mobile data. It plays from the gated `/audio/` path, so the page never carries the podcast token.
   - The duration, and a chapter list built from `episodes/<date>.json` — tap a chapter to seek.
   - Speed buttons (1×, 1.25×, 1.5×), and the playback position remembered per episode.
   - Media Session metadata (title, artwork, and previous/next chapter on lock-screen controls, where supported).
   - The archive page's footer carries the subscribe link and one line on adding a private feed: Apple Podcasts → Library → Follow a Show by URL, or Pocket Casts or AntennaPod → add by URL.
4. **Regeneration discipline.** Both feeds and the archive index regenerate from the full published set on every export — never by appending strings — so a corrected or re-exported edition can't leave the feeds inconsistent with the pages.

**Verify before moving on:**

- [ ] Subscribe in a real podcast app on the owner's phone and tablet: Apple Podcasts on iPhone and iPad (and the Mac, if used), and one Android app if an Android device is at hand. The latest episode appears, downloads and plays; the previous one is still listed; chapters show where the app supports them.
- [ ] `curl -I` on the MP3 returns `200` with the right `Content-Length`, and `curl -r 0-1023` returns `206` with the right `Content-Range`. A podcast feed validator passes: enclosure lengths equal the R2 object sizes, and GUIDs are stable across a re-export.
- [ ] The web player's chapters seek correctly in iPhone Safari, on an iPad, and in desktop Chrome, Safari and Firefox, in the Dark and Paper themes. The iPhone lock screen shows the episode title.
- [ ] Rotating the token makes the old feed and MP3 URLs `404` and the new ones work — proving the lever works before it's ever needed.
- [ ] `docs/podcast-feed.gif` is recorded (subscribe and play, phone viewport) and added like Step 12's.

**You learn:** that distribution formats are contracts — a GUID or an enclosure length is a promise other people's software relies on, kept by regenerating from stored facts, never by patching output.

---

## Decisions for the owner

Approving this phase means deciding these. Each has a recommendation and a default; the defaults are what gets built if the owner approves the phase without itemizing.

| # | Decision | Recommendation | Default if unitemized |
|---|---|---|---|
| 1 | **Surface host: Cloudflare Worker + R2**, superseding Section 2.1's GitHub Pages row and Step 10's public-edition bullet. **A Section 6 item:** R2 is enabled through a checkout flow that asks for a payment method. Expected $0; cap: a $1 account budget alert (Cloudflare's hard limits don't cover R2), plus a retention lever (delete old MP3s) if storage ever nears 10 GB. Month to month. | Approve. Already directed on 2026-11-25 ("等worker弄好再修cloudflare": the Worker code landing is the fix). | Cloudflare, with the $1 alert |
| 2 | **Access posture.** Reading pages behind Cloudflare Access (Zero Trust **Free**: payment details required at onboarding, $0 for up to 50 users), one-time PIN, one-month sessions. The `/pub/*` prefix bypasses Access for public static files and for the token-checked feeds and audio, because podcast apps and feed readers can't log in. | Adopt, with the caveat in Step 15 item 2 understood: audio and feeds are obscurity-private; pages are login-private. | Adopt as described |
| 3 | **Hostname: `workers.dev`.** Settled by Cloudflare's one-click Access for `workers.dev` and Preview URLs *(verified)*. No domain to buy or renew. | Confirm | `workers.dev` |
| 4 | **Episode shape:** one bilingual episode a day, about 18 minutes typical and at most about 28 (estimate); an intro with the top 3 headlines; English then Chinese per story; one narrator per language; a five-term vocabulary spotlight once per episode. Separate English and Chinese episodes would double the feed bookkeeping for a preference nobody has expressed. Two-host is deferred until Step 8's self-check exists. | Adopt | One bilingual episode, one narrator per language |
| 5 | **Text-to-speech, free first:** build and verify on local macOS voices (no account) → production on **Google Chirp 3: HD** inside its free allowance, after the audition → optionally, later, **Gemini 2.5 Flash TTS** for more expressive delivery (about $8–13 a month, estimate; its own approval). **The Section 6 item for the middle rung:** a Google Cloud billing account (payment method). Cap: 900,000 characters a month **enforced in code**, plus Google's spend-cap budget where it covers the service (otherwise a $1 alert). Expected $0. Month to month; re-confirmed at the audition. | Approve the ladder. The Google account is created only when Step 14 reaches its switch. | macOS voices until approved, then Chirp 3: HD with the code cap |
| 6 | **The podcast gate:** Steps 14–15 start after Step 6 has run unattended for two mornings — this draft's reading of decision #11's "until v1 is in daily use" (the plan never defines the phrase; two unattended mornings is Step 7's prerequisite, borrowed as the bar). | Keep the gate for 14–15 on that reading; Steps 12–13 aren't gated (the surface serves whatever editions exist). | Gate kept, on that reading |

---

## Costs (Section 6 format)

| Item | Expected | Ceiling / cap | Approval |
|---|---|---|---|
| Cloudflare Workers, free plan | $0 (100,000 requests a day, 10 ms CPU per request) | The free plan has no overage billing; past the daily limit, requests fail *(viable)* | Covered by Decision 1 |
| Cloudflare R2 | $0. Growth is about 0.27 GB a month typical (0.40 at worst), so the 10 GB free tier lasts about 3 years (2 at worst) *(estimate)* | $1 account budget alert; past 10 GB, $0.015 per GB-month — cents | **Decision 1, a Section 6 item** (subscription with a payment method) |
| Cloudflare Zero Trust (Access) | $0 (Free plan, up to 50 users) | — | **Decision 2, a Section 6 item** (payment details at onboarding) |
| Google Cloud TTS, Chirp 3: HD | $0: about 0.31M characters a month typical and 0.47M at worst, against a 1M free allowance *(estimate; allowance verified)* | 900,000 characters a month, enforced in code; spend-cap budget or $1 alert. If the free allowance disappeared: about $9–14 a month at $30 per 1M | **Decision 5, a Section 6 item** |
| Gemini 2.5 Flash TTS (optional, later) | About $8–13 a month at list price ($10 per 1M audio tokens, 25 tokens per second of audio) *(estimate)* | Its own cap | Separate approval; not part of this phase's default |
| Azure AI Speech (only if the audition picks it) | $0 on the free F0 tier in typical months, but F0 stops at 0.5M billable characters, and Chinese counts double; on the paid S0 tier, about $6–9 a month *(estimate)* | Its own approval would replace Decision 5's — never both | Only if chosen in Step 14 |

**Duration:** every item runs month to month until the owner cancels it. Cancelling any of them leaves the local system intact, because every fact lives in SQLite on the Mac and every surface is regenerable.

---

## Risks and open questions, honestly

- **Faithfulness is the real risk, and this phase makes it audible.** Section 0.4 documents the local model misstating a speaker, adding a claim and translating a brand name. This review's measurement run (2026-11-25) added two more *(verified)*:
  - one summary ended with the model commenting on its own source ("No specific performance metrics… are provided in the available excerpt");
  - another named different actors in English and Chinese ("the White House or tech leaders" versus "特朗普或科技界领袖").

  The daily schedule auto-publishes (`approval: 'auto'`, Step 6), so every morning's episode is unreviewed. Mitigations already in the design: the script invents nothing, the audience is the owner, and two-host is deferred. The real fix remains Step 8's self-check or Section 7.2's rank-1 experiment; this phase doesn't pretend to be either.
- **The token will eventually leak or feel uncomfortable** — a forwarded link, a lost phone. Rotation is built and verified in Step 15 so the answer is a re-export, not a redesign.
- **The installed app on iOS may not keep the Access login** *(uncertain)*. Step 13 tests it; the fallback is reading in Safari.
- **Free tiers are other companies' decisions.** Google's allowance and Cloudflare's free plans can change. The defenses are structural: the TTS provider is one module, the code cap stops spend before it starts, the surface is static files any host can serve, and the facts live in SQLite on the Mac.
- **The Mac is still the newsroom.** The surface makes reading independent of the Mac, not production. If the Mac sleeps through a morning, that day's edition and episode arrive after the schedule's catch-up run, and the index shows the late entry.
- **Open question: Lily on the Access allowlist?** Costs nothing and changes nothing structurally; the owner's call.
- **Open question: episode length.** About 18 minutes is an estimate from measured summaries (n = 14), not a measured episode. Step 14 records the real duration. If it's too long, the lever is fewer stories in the audio (a top-N setting), an editorial call for the owner.

---

## Appendix A — Text-to-speech evidence (checked 2026-11-25; prices move, so re-check at Step 14)

**The volume, measured.** On 2026-11-25 this review summarized 14 live stories (2 from each of the 7 feeds) with the owner's `newsroom-qwen` model and the Step 4 prompt (v2, with vocabulary), then measured the output *(verified, n = 14, single-source stories)*:

| Field | Mean | Max |
|---|---|---|
| English headline | 90 characters (13 words) | 153 characters (22 words) |
| English summary | 243 characters (36 words) | 382 characters (59 words) |
| Chinese headline | 31 characters | 67 characters |
| Chinese summary | 86 characters | 132 characters |
| Vocabulary items per story | 3 | 5 |
| Summary time per story on the M3 | 18 s | 30 s |

Per story that's about 330 English and 117 Chinese spoken characters (max 535 and 183). The speaking rates were cross-checked on the prototype's sample episode: three of these stories, read by the macOS voices, ran 4%, 16% and 24% shorter than the rates below predict *(verified, n = 3)*. So the rates lean slow, and the durations below lean long; neural voices may pace differently. For a 20-story episode, with the intro, spotlight and outro from Step 14 *(estimate)*:

| | English characters | Chinese characters | Duration at ~900 EN / ~270 ZH characters a minute, plus pauses | Per month (×30.4) |
|---|---|---|---|---|
| Typical (means) | ≈ 7,800 | ≈ 2,400 | ≈ 18 min | ≈ 0.31M characters |
| Worst (every story at the measured max) | ≈ 11,900 | ≈ 3,700 | ≈ 28 min | ≈ 0.47M characters |

Draft 2 assumed 18,000 English and 5,000 Chinese characters (about 40 minutes and 0.7M a month) — about twice the measured volume. Even its larger figure fit Chirp 3: HD's free allowance, so the recommendation doesn't change; the length and storage numbers do. Stories built from several sources may run longer, up to the prompt's 80-word guidance, and the prompt's limits are guidance, not enforced (headlines reached 22 words against a 12-word guidance).

**Is there a better option on Google Cloud?** At $0, no; for a few dollars a month, possibly. The ranking for this project:

| Google option | Mandarin (`cmn-CN`) | Strengths here | Price | Verdict |
|---|---|---|---|---|
| **Chirp 3: HD** | Supported, not marked Preview *(verified: Chirp 3: HD docs)* | 30 voices whose names work across locales; MP3 output; pace control, pause markup and custom pronunciations | **1M characters a month free**, then $30 per 1M *(verified on localized copies of Google's pricing page; the English page didn't render for the checker)* | **Production default.** Our 0.31–0.47M a month costs $0 |
| **Gemini 2.5 Flash TTS** (Gemini-TTS) | **Preview** *(verified: Gemini-TTS docs)* | Style control in plain language ("calm morning-news delivery"), and multi-speaker dialogue for the deferred two-host format | $0.50 per 1M input tokens plus **$10 per 1M audio tokens**, 25 audio tokens per second → **about $8–13 a month** *(estimate)*; no free allowance found | **The "optimize later" rung**, if the owner wants more expressive audio and approves the cost. Limits: 4,000 bytes of text and about 655 s of audio per request |
| Gemini 2.5 Pro TTS | Preview | Higher quality than Flash | About 2× Flash (about $16–27 a month) | Not worth it at this stage |
| Gemini 3.1 Flash TTS | Preview, voices in Preview | Newest | Conflicting prices across copies of the pricing page | Wait until it's generally available |
| Gemini 3.8 Flash / Flash-Lite TTS | — | Generally available, but only through Google's Agent Platform API, not the Cloud TTS API *(verified: Gemini-TTS docs note)* | — | Not reachable through the API this plan uses |
| Neural2 / WaveNet / Standard | Yes | Larger free tiers (Standard: 4M characters a month) | Cheaper | An older sound; there's no need while Chirp's free allowance covers the volume |

This matches the owner's "start free, then optimize with a low-cost, controllable paid service": local voices first (no card) → Chirp 3: HD's free allowance (card on file, cap in code) → Gemini-TTS only if wanted (low cost, controllable through prompts and the same code cap).

**Other candidates, outside Google:**

| Candidate | English | Mandarin | Cost at the measured volume | Verdict |
|---|---|---|---|---|
| **macOS system voices** (`say`) | Usable (Samantha) | Usable (Tingting, and others) | $0, installed, no account *(verified on this Mac)* | **Development and $0 fallback provider** (Step 14 item 1); below the production bar for a daily listen |
| Azure AI Speech, Neural | Very good, with full SSML | The deepest native catalogue (`zh-CN-XiaoxiaoNeural`, `zh-CN-YunyangNeural`) | Chinese characters bill as two (per Draft 2's source; not re-checked). Billable ≈ 0.38–0.59M a month. The free F0 tier allows 0.5M and then stops; the paid S0 tier bills from the first character, so the free allowance and paid overage don't stack *(viable)*. Draft 2's "$5.40 effective" combined them | The quality challenger, auditioned through its web demo |
| ElevenLabs | Best-in-class expressiveness | Supported; **no independent test of its Mandarin quality was found** | Roughly $12–37 a month (Draft 2's figures scaled to the measured volume; prices not re-checked) *(uncertain)* | Not the default: expensive, and the least-verified Mandarin |
| Kokoro-82M (local, open weights) | Excellent for its size | Supported, but the model card rates Mandarin as partial | $0 (local compute) | An optional audition control; the macOS voices need no install |
| CosyVoice 3 (local, open) | Good | Arguably the best open Chinese TTS | $0 plus compute | Speed on the M3's GPU is **unmeasured**. Draft 2 said this needs "a GPU this project doesn't have," but the M3 runs the 9B LLM on its GPU. Not recommended now: a Python toolchain, and no measurement |
| Microsoft Edge TTS (`edge-tts`) | Azure quality | Azure voices | $0 | **Ruled out:** a reverse-engineered endpoint whose use outside Edge breaks Microsoft's terms. Not even for the audition |
| OpenAI TTS (`tts-1`, `gpt-4o-mini-tts`) | Very good | "Optimized for English" — no native Mandarin voice | — | **Ruled out:** the Mandarin bar, and a reported shutdown on **2027-01-06** (announced 2026-10-01; one forum thread disputes that it's on the official deprecations page) *(viable)* |
| Amazon Polly, Neural | Good | One Mandarin voice (Zhiyu) | — | Ruled out: one voice isn't a newsroom (not re-checked) |
| Cloudflare Workers AI (`melotts`) | Plain | One Chinese voice; returns WAV | $0 within the free allowance | Ruled out on quality (not re-checked) |

**Sources (2026-11-25):**

- **Google (primary):** Chirp 3: HD docs (`docs.cloud.google.com/text-to-speech/docs/chirp3-hd`); Gemini-TTS docs (`…/docs/gemini-tts`); TTS quotas (5,000 bytes per request); pricing on localized copies of `cloud.google.com/text-to-speech/pricing` (the English page renders its tables with JavaScript and didn't come through); and Google Billing's spend-cap budgets page.
- **OpenAI:** the deprecation date as reported by trackers and the OpenAI developer forum.
- **Mandarin speaking rate:** Draft 2's sources (a City University of Hong Kong broadcast-corpus study; arXiv 2112.06223).
- **Measurement:** this review's script against live feeds and `newsroom-qwen`.

---

## Appendix B — Cloudflare facts (official `developers.cloudflare.com`, checked 2026-11-25 unless marked)

- **Workers, free plan:** 100,000 requests a day and 10 ms CPU per invocation (Draft 2's figures, not re-checked). A Worker streaming an R2 object spends almost no CPU *(viable)*.
- **Workers Builds:**
  - the root directory defaults to the repo root and holds the wrangler config;
  - the deploy command defaults to `npx wrangler deploy`, using the wrangler version in `package.json`;
  - Wrangler v3+ overrides a mismatched name automatically (`WRANGLER_CI_OVERRIDE_NAME`);
  - the build image defaults to Node 24 and reads `.nvmrc`; pnpm runs through Corepack, honoring `packageManager`.
- **Access for Workers:**
  - one click enables Access on `workers.dev` and Preview URLs (changelog 2025-10-03; reusable policies since 2025-12-03);
  - the docs recommend validating the `Cf-Access-Jwt-Assertion` JWT in the Worker;
  - path-scoped applications with a **Bypass** policy are the documented way to keep an endpoint public;
  - Zero Trust onboarding asks for payment details even on the Free plan;
  - **no podcast app or feed reader can complete an email-PIN login** *(viable)*, which is why feeds and audio take the token path.
- **R2:**
  - getting started means completing a checkout flow for an R2 subscription (that the checkout asks for a payment method is *viable*, not re-checked);
  - free usage per month: 10 GB-month of storage, 1M Class A and 10M Class B operations (per the billing docs' invoice lines), with no egress fees;
  - the binding's `get()` accepts request headers for `range` and `onlyIf`;
  - buckets stay private, served only through the Worker's binding — never a public bucket, never `r2.dev`.
- **Workers static assets** answer a `Range` request with a full `200`, not a `206` — Safari's media playback needs ranges. Audio must come from R2 through the Worker.
- **Spending controls:** hard spending limits exist for Workers and Durable Objects only; other products use email or budget alerts.
- **Pages (and Workers static assets) aren't used,** for one deciding reason: the content is generated daily on the Mac and must not go through git. The repo is public, so content in git would be public, and daily MP3s would bloat it. Deploying content would also tangle it with code deploys. One Worker plus one bucket keeps them apart.
- **KV and D1 aren't used.** KV reads are eventually consistent and the free plan caps writes at 1,000 a day (per Draft 2; not re-checked); a once-a-day writer gains nothing over generated files. D1 is the upgrade path if the archive ever needs search.

---

## Appendix C — How this folds into `plan.md` on approval (checklist for whoever does the edit)

Do it on a fresh branch from `master`, **after #16, #17 and #18 have merged**; all three edit `plan.md`.

1. **Section 1's phase table:** add "Phase Four (proposed): Steps 12–15 — the surface and the sound" as its own row after Phase Three. The "Later" row keeps Steps 10–11.
2. **Section 2.1:** annotate the GitHub Pages row "superseded by Phase Four (Step 12)". Update the Worker placeholder row: its role is decided (the publish surface, Step 12), and "expected until it has a job, at Step 10 at the earliest" becomes Step 12. Add rows for R2 + Access and for the TTS provider module.
3. **Section 4 (Architecture):** add the site, R2 and Access components and the episode child workflow (the diagram above).
4. **Section 5:** add Steps 12–15 as written here: `###` headings, diagrams via `scripts/plan-diagrams.ts` and regenerated SVGs, and four rows in the GIF table (`published-edition.gif`, `reading-page.gif`, `podcast-episode.gif`, `podcast-feed.gif`). The README embeds GIFs in its "See it work" section; it has no table. Annotate Step 10's "Public edition" bullet as superseded and its "Audio edition" bullet as absorbed into Step 14.
5. **Section 6:** answer the open question "What is the Cloudflare Worker for…" (the publish surface, Step 12). Add the R2, Zero Trust and Google billing accounts to the cost rules as approved items, with caps, when they're exercised.
6. **Section 7.2:** replace "Paid text-to-speech: audio is a later goal" and "Hosting a web UI: none exists yet" under "Not recommended now" with pointers to Decisions 1, 2 and 5.
7. **Section 7.3:** log the approval, Decisions 1–6 as decided, and each Section 6 item (provider, cap, date) when it's exercised.
8. **Section 8:**
   - the podcast goal row's state becomes "Drafted as Phase Four (Steps 14–15), approved YYYY-MM-DD";
   - add the surface row: "A published reading surface for the daily edition (private, phone/tablet/desktop, installable) — drafted as Phase Four (Steps 12–13), approved YYYY-MM-DD";
   - mark the "A public site" and "An audio edition" candidates as taken up by Phase Four.
9. **Sections 0.2 and 0.3:** note Phase Four's draft and approval state alongside the Step 5/6/7 lines, and update the "Cloudflare Worker has no job yet" row.

---

## Appendix D — Review log: what was checked, and what changed

**Process, candidly.** Draft 1 failed its own consistency check with four blockers, including an arithmetic contradiction in the episode duration. Draft 2 fixed those. This review (Draft 3) found the duration and volume still about twice the measured reality, plus five blockers of its own, listed below.

**What this review checked:**

- **The code** on `origin/step-7-cloud-prep` (head `659621b`): `dailyEditionWorkflow`, the edition activities, the schema, the summary prompt and schema (v2), the worker LaunchAgent, and the console's edition page.
- **`plan.md`** Sections 0–8 on the same branch.
- **Cloudflare's docs** through Cloudflare's documentation search.
- **Google's docs:** Chirp 3: HD, Gemini-TTS, quotas, and pricing (localized copies).
- **Apple, MDN and OpenAI** sources, via web search.
- **On the owner's Mac:** ffmpeg (absent); the macOS voices (present); `canonicalizeUrl` on `javascript:` and `data:` URLs (passed through); the Temporal SDK 1.26 type names used in Step 14; and a 14-story summary measurement with `newsroom-qwen` (Appendix A).
- **A reading-page prototype** (Step 13's design reference), served locally and checked in the browser:
  - at 320, 375, 768, 1024 and 1440 px, with Light, Dark and Paper and all three language modes each exercised (not every combination at every width), and no horizontal scroll at any width checked;
  - side by side from 1024 px up, with the English and Chinese headlines level;
  - the reader's theme choice overrides both the system setting and a host's;
  - tapping a chapter seeks (chapter 3 → 93.25 s), and the speed and lock-screen metadata work.

  Building it found three problems, now fixed and written into Step 13: the phone header covered story headlines; the side-by-side headlines didn't line up; and the "increase contrast" override lost to the theme colors on CSS specificity. A private hosted copy is for checks on a real phone and tablet.

**Findings and fixes** (B = blocker, S = should-fix, N = nit):

| # | | Finding | Evidence | Fixed in |
|---|---|---|---|---|
| 1 | B | R2 and Zero Trust both need a payment method on file; Draft 2 asked approval only for Google | Verified (Zero Trust); viable (R2's checkout) | Decisions 1–2, Costs, Step 12 item 1 |
| 2 | B | "Feeds and audio not behind Access" can't happen on one hostname without a path-scoped Bypass application; Draft 2 had none | Verified pattern; `workers.dev` specifics to confirm | Step 12 item 6, Step 15 item 2 |
| 3 | B | Audio needs byte-range (`206`) and `HEAD` support; Draft 2's Worker omitted it, and static assets can't do it | Verified | Step 12 item 2 |
| 4 | B | Adding `exportEdition` after `publishEdition` without `patched()` fails the Step 4 replay test in CI, and queries of old runs | Viable | Step 12 item 4 |
| 5 | B | Edition pages were marked "immutable" yet change when the player lands, and on re-export | Verified (internal) | Step 12 item 2 headers |
| 6 | S | MP3 upload "as part of `exportEdition`" contradicted "audio arrives after publishing" | Verified (internal) | Step 14 items 4 and 7 (`episodeWorkflow`, `exportEpisode`) |
| 7 | S | Episode volume and length were about twice the code's limits and the measured output (40 → about 18 minutes) | Verified, n = 14 | Appendix A, Step 14 item 2, Decision 4, Costs |
| 8 | S | Azure's "$5.40 effective" stacked the F0 allowance with S0 overage | Viable | Appendix A |
| 9 | S | A billing alert isn't a cap | Verified | Step 14 item 6, Decision 5 |
| 10 | S | ffmpeg isn't installed on the Mac (Draft 2: "already in the toolchain"), and the LaunchAgent has no `PATH` | Verified | Step 14 item 5 |
| 11 | S | How secrets reach a launchd-run worker was unspecified | Viable | Step 12 item 3 |
| 12 | S | A reading feed behind Access can't work for feed readers | Viable | Step 13 item 9 |
| 13 | S | A token inside R2 keys turns rotation into an archive copy, and the token route could expose gated pages | Viable | Step 12 item 2, Step 15 item 2 |
| 14 | S | Preview/version URLs would serve the bucket publicly | Verified | Step 12 item 2 (`preview_urls: false`) |
| 15 | S | "Builds turn green on their own" depends on the root directory, the pinned wrangler, and the bucket existing | Verified | Step 12 items 1–2, Verify |
| 16 | S | Static HTML needs escaping, a link allowlist, a CSP and the JWT check; `canonicalizeUrl` passes `javascript:` through | Verified | Step 12 items 2–3 |
| 17 | S | Byte-identical re-exports need deterministic rendering | Viable | Step 12 item 3 |
| 18 | S | The kill test re-ran the export by hand instead of proving Temporal resumes it | Viable | Step 12 Verify |
| 19 | S | Synthesis lacked timeouts, retry rules, non-retryable types, the 5,000-byte request limit and an ID reuse policy | Verified (SDK, quotas) | Step 14 items 2 and 4 |
| 20 | S | The audition needed Google and Azure accounts nobody had approved, and suggested Edge TTS despite its terms | Viable | Step 14 item 3, Appendix A |
| 21 | S | The audition didn't test English names inside Chinese sentences, which the v2 prompt guarantees | Verified (prompt) | Step 14 item 3 |
| 22 | S | Decision 3 can close: Access protects `workers.dev` in one click | Verified | Decision 3, Step 12 item 6 |
| 23 | S | Appendix C missed Sections 2.1 (Worker row), 4, 6, 7.2, 0.3 and the merge-order constraint | Verified | Appendix C |
| 24 | S | Step 10's Public edition and Audio edition stretches would be throwaway work just before this phase | Viable | "Before Step 10" note |
| 25 | S | The owner's device and theme brief: installable app, a paper theme, high contrast, side-by-side at wide widths, the manifest outside Access, the iOS login risk, player features | Owner request | Step 13 rewrite, the prototype |
| 26 | S | A web player playing from the token path would have put the podcast token into every page's HTML | Viable | Step 12 item 2 (gated `/audio/`), Step 15 item 3 |
| 27 | N | `<language>` holds one code; the feed also needs directory blocks and artwork rules | Verified (Apple artwork) / viable | Step 15 item 1 |
| 28 | N | Gendered pronouns for the owner and Lily, and an agent nickname, in a text headed for the public plan | — | Neutral wording throughout |
| 29 | N | "The README GIF table" doesn't exist; the table lives in `plan.md` Section 5 | Verified | Steps 12–15 Verify |
| 30 | N | "CosyVoice needs a GPU this project doesn't have": the M3 has a GPU; local speed is unmeasured | Verified (plan Section 1) | Appendix A |
| 31 | N | The console shows source IDs for missing sources; the reader should see names | Verified | Step 13 item 6 |
| 32 | N | The spotlight-term choice and the intro length were unspecified (determinism, listening time) | — | Step 14 item 2 |

**Side findings outside this phase, for `plan.md`'s owners:**

- `canonicalizeUrl` keeps `javascript:` and `data:` URLs; rejecting non-HTTP(S) links at ingest is a small fix.
- Headlines average 13 words, against the prompt's 12-word guidance; zod's `.describe` isn't enforced.
- With the vocabulary list, summarizing took about 18 s a story on the M3 (n = 14), so an edition is about 6 minutes of model time — Section 6's "2–3 minutes for 20 stories" predates the vocabulary feature.
- The two new faithfulness examples under Risks belong in Section 0.4.

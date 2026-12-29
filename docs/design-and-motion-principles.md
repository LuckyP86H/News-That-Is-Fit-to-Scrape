# Visual and motion principles (2026-12)

A reusable specification for every visual surface and figure in Cicada: the reading
site (`packages/core/src/site/`), the operator console (`apps/console/`), and the
architecture diagrams (`docs/`). Built on the decisions in
[`next-phase-ui-plan.md`](next-phase-ui-plan.md) and unified under Hallmark's
**Ribbon** design system.

## 1. Core perspective: craft over toolchain size

A website feels generic or AI-assembled when effects substitute for editorial
judgment: boxed SaaS cards stacked around news copy, purple-to-blue gradient veneer,
floating hover lifts, tracked all-caps chrome, unaligned vertical voids, curved
border-shadow artifacts, mismatched surface washes, and abrupt modal snaps. Adding
a larger animation engine does not solve any of those constraints; each figure still
needs deliberate rules for **layout, color, captions, and timing**.

Every visual choice in this project follows four rules:

1. **Hierarchy before ornament.** Alignment, measure (`.tx` capped at `65ch` / `42rem`
   and `.brief .list` capped at `46rem` inside a `76rem` editorial page; `72rem` /
   `max-w-6xl` two-zone workbench in the console), a disciplined **4px spacing scale**,
   and at most **3 font weights** per surface (`400, 500, 600` on both the site and the
   console) carry structure. Crisp `1px` broadsheet hairlines replace boxed SaaS cards,
   40px colored icon tiles, tracked uppercase labels, and middle-dot metadata strings so
   headlines, first-sentence teasers, and `"Why it matters"` takeaways carry attention.
2. **One unified Ribbon token system across all surfaces.** The reading site, the
   operator console, and the architecture figures share Hallmark's **Ribbon**
   palette (`restrained` posture, zero pure `#000`/`#fff` literals, zero color
   literals outside `:root` / `@theme static` token blocks):
   - **Light (`dawn` warm off-white paper):** canvas `#f8f5ef`, surface `#fdfbf7`,
     raised `#fefcf8`, sunk `#ede8de`, ink `#1a1714`, reading text `#35302a`, muted
     `#5c554c`, hairline `#ded8cc`, strong rule `#c2b9aa`, and locked amber
     editorial signal `#8f4300` (`#fdfbf7` on-accent ink, `#f3e7d4` soft wash).
   - **Reading (`parchment`, site only):** warm parchment canvas `#f1e8d6`, surface
     `#f8f2e4`, raised `#fcf8ee`, ink `#241b11`, reading text `#3c3021`, muted
     `#60503b`, hairline `#d9cbb0`, amber-espresso accent `#7b390c`, soft wash
     `#eadcc0`, and walnut audio deck (`#261c13 → #312419 → #3d2d1f`, solid
     `#2d2117`), harmonizing every accent to parchment and espresso rather than
     leaking cool tints.
   - **Dark (`two-in-the-morning` blue-black night):** canvas `#0b101d`, surface
     `#111829`, raised `#161f33`, sunk `#1c273f`, ink `#edeae2`, reading text
     `#c8cdd9`, muted `#95a0b8`, hairline `#253048`, strong rule `#374666`, and
     locked amber editorial signal `#eab56c` (`#1a1308` on-accent ink, `#27231e`
     wash). Depth in dark mode comes from stepped surface lightness and inset
     hairlines with drop shadows off.
   - **Machined studio audio deck:** deep ink-slate (`#111723 → #161f2f → #1c273b`,
     solid `#141b28`) with `#f2efe9` ink, `#b8c2d6` muted captions, and `#eab56c`
     lit play control — replacing the old purple-to-blue gradient across Light and
     Dark modes (and pairing with the warm walnut deck in Reading mode).
   - **Accessible topic & status tokens:** all 7 topic inks (`--cat-models` through
     `--cat-business`) live in `:root` and are gated at `≥ 4.5:1` WCAG AA across all
     3 site themes by `packages/core/test/site-themes.test.ts`; the console maps
     Ribbon semantic status tokens (`status-ok`, `status-warn`, `status-err`) via
     Tailwind v4 `@theme static` (`apps/console/app/tokens.css`), eliminating all
     stock Tailwind palette utilities.
   - **Typography pairing:** `apps/site` uses zero-webfont system grotesk (`--sans`
     / `--display`) and Reading editorial serif (`--serif` / `--serif-zh`) to honor
     strict CSP (`font-src 'self'`, no `@font-face url()`) and the `30.5 KB`
     gzipped first-visit budget; `apps/console` pairs `Instrument Sans` (display),
     `Figtree` (body/UI), and `JetBrains Mono` (ISO dates, workflow IDs, tabular
     counts) via `next/font/google`.
3. **Motion must answer a user question.** An animation is kept only when it
   clarifies one of four things:
   - *Spatial origin / layering* — where a sheet, menu, or appended day came from.
   - *State change* — story expand/collapse, active tab or topic, play/pause, busy
     versus failed load, read state.
   - *Scroll or playback position* — the sticky day bar revealing the date when its
     heading scrolls out of sight; the active transcript line handoff.
   - *Input acknowledgement* — restrained tactile response on primary controls.
4. **Restraint by default.** Never animate cards upward on hover (`translateY` lift
   on news items is decorative noise), never hide news behind scroll-reveal fades,
   never loop decorative effects, keep `:focus-visible` outlines instant (zero
   outline transition), and respect `prefers-reduced-motion: reduce` on every
   transition and keyframe.

## 2. Shared motion grammar

| Token | Value | Use |
|---|---|---|
| `--ease` | `cubic-bezier(.22, 1, .36, 1)` | Swift departure, calm settle; zero spring overshoot or bounce. |
| `--t-fast` | `140ms` | Direct manipulation: tab/filter highlight, disclosure chevron rotation, hover hairline, theme menu settle, archive chevron nudge, tactile button press. |
| `--t-med` | `220ms` | Layer and disclosure transitions: story body reveal, sticky day bar date handoff, mini-player dock/hide, full player sheet and backdrop, active transcript turn handoff. |
| `--t-slow` | `300ms` | Structural arrivals and progress: appended previous day settling into the feed, console progress-bar GPU `scaleX` transform update. |

- **Reduced motion (`prefers-reduced-motion: reduce`):** All keyframe arrivals and
  transitions are disabled; state changes are immediate and unambiguous.
- **No `transition: all` or layout-thrashing progress transitions:** Every
  transition names the exact CSS properties it animates (`opacity`, `transform`,
  `color`, `background-color`, `border-color`, `box-shadow`). The console progress
  bar animates GPU-composited `transform: scaleX(...)` from `origin-left` instead of
  transitioning `width`, and `:focus-visible` rings appear immediately without
  transition lag.

## 3. Figure-by-figure visual and motion specification

| Figure / surface | Layout & captions | Color & surface | Purposeful motion | Restrained / disallowed |
|---|---|---|---|---|
| **Masthead & controls** (`page.ts`, `styles.ts`) | Slim sticky bar (`4rem`); original Cicada mark, archive link, 3-way language tabs (`EN / 中文 / 对照`, `44px` touch targets with `white-space: nowrap` so CJK labels never wrap vertically at `375px`), and theme menu (`<details>`, not the Popover API). Auto-closes on pointer choice while staying open for keyboard arrow traversal. Sentence-case labels (`≥ 12px` min text), zero middle-dot `aria-label` strings. | Translucent Ribbon `--bg` (`#f8f5ef` / `#f1e8d6` / `#0b101d`) with hairline `--line`; quiet raised surface for active tab. | `140ms` tab & control feedback; `140ms` subtle downward settle on theme menu open; explicit `:active` / `:disabled` and instant `:focus-visible`. | No masthead shrink/bounce on scroll; no vertical CJK tab wrapping on phones; no tracked uppercase chrome. |
| **Sticky day bar & folio** (`.dbar`, `.folio`) | Sticks below masthead; bleeds cleanly (`--p`) on phone/tablet and sits flush with the editorial column on desktop; uses an editorial running dateline (`.folio`, sentence case, replacing `.eyebrow`) and `Latest` indicator; reveals `.dd` date (hidden state scoped under `.js` for progressive enhancement) the instant `.dh` scrolls out of view (`IntersectionObserver` on `.dh`), plus non-wrapping jump-back control on older days. | Translucent `--bg`; hairline `--line` bottom edge appears only in `.past`. | `220ms` opacity + `4px` rise on `.dd` date handoff; smooth scroll back up when reduced motion is off. | No tracked-uppercase eyebrows, no hidden `.dd` when JS is off, no ragged side gaps, no abrupt `display:none` flash. |
| **Frontispiece & Top stories** (`.top`: lead + 2 featured) | Broadsheet hairline editorial front page (`1.55fr / 1fr` on desktop) separating the lead dispatch and two featured dispatches with crisp `1px` `--line` hairlines and a top editorial rule on the lead (no boxed SaaS cards). Lead headline, whole first-sentence teaser (`.dek`), and `"Why it matters"` flow cleanly from the top (`align-content: start`). Expanding the lead shifts featured dispatches to `1fr 1fr` beneath two lead editorial zones; expanding a featured story opens **in place** (`align-items: start`) so sibling dispatches never stretch into blank slabs. Switching global language tabs clears stale per-story alternate-language toggles. | Quiet `--bg` / `--surface` editorial sheet with `1px` `--line` hairlines and `:root` `--cat-*` topic ink (harmonized to `--accent` in Reading theme). `"Why it matters"` (`.wt` and `.why`) shares one flat `3px` left border on `--wash` with crisp corners (no curved inset-shadow artifact). Source links pair clean labels with CSS-masked inline SVG chevrons. | `140ms` headline colour on hover/focus + disclosure chevron rotation (`180deg`); `220ms` opacity + `4px` settle on expanded `.b`. Hover darkens hairline and headline ink without lifting the block. | No boxed SaaS containers, no `translateY(-2px)` hover float, no tracked all-caps category tags, no glued `↗` arrows, no empty stretched sibling slabs. |
| **Topic filter, More stories & Headlines only** (`.topics`, `.more`, `.brief`) | Flat hairline-ruled topic filter bar (not puffy SaaS pill selectors). Stories sit in a hairline-divided single column on phones and a center-divided two-column broadsheet ledger on wider screens (`More stories`), expanding **in place** (`align-items: start`), with quiet `10%` `--cat` tinted topic tags + inline `14px` topic glyphs replacing `40px` colored icon tiles; `Headlines only` (`.brief`) stays single-column capped at `46rem` measure. Sentence-case labels (`≥ 12px`), 4px spacing scale, and 3 font weights (`400, 500, 600`). | Hairline `--line` ledger over `--bg` / `--surface` with `:root` `--cat-*` topic glyphs and `10%` tint tags. | Same `140ms` chevron rotation / hover ink + `220ms` `.b` reveal as Top stories. | No `40px` colored rounded icon tiles, no puffy pill-radius filter bars, no column teleportation or card hover bounce. |
| **Listen instrument, mini-player & transcript sheet** (`.lc`, `.mini`, `.pp`) | Machined Listen instrument sits beside the day heading (`Listen` + duration and `AI voices` + hosts spaced cleanly by flex baseline with zero middle dots; compact `44px` play button at `≤ 360px`). Mini-player docks at bottom when active, hides speed toggle on phones (`< 40rem`, where speed stays one tap away in `#panel`) so the track title keeps room alongside `−15`, play, `+15`, and `×` dismiss; hides smoothly while `#panel` dialog is open; dismissing pauses playback, clears the dock, and resets `mediaSession`. Transcript turns carry a flat `3px` left accent bar with balanced scroll padding. | Machined ink-slate `--deck` (`#111723 → #161f2f → #1c273b`, solid `#141b28`) with `#f2efe9` ink, `#b8c2d6` muted captions, `#eab56c` lit play control, and subtle `inset 0 1px 0` bevel; warm walnut (`#261c13 → #312419 → #3d2d1f`) in Reading theme. | `220ms` dock entrance on `#mini` (dismiss is immediate so focus/playback settle at once; dock fades only under `#panel`); `220ms` sheet rise + backdrop fade on `#panel`; `220ms` highlight transition between active transcript turns; `140ms` tactile press on `.play` and hover feedback on transport buttons. | No purple-to-blue gradient, no pulsing glow rings, no persistent undismissible dock, no modal/dock overlap, no middle-dot metadata strings. |
| **Feed continuation** (`.older`, `.load`) | Real link to previous edition (works without JS); comma-separated date and story count (`Thursday, November 26, 16 stories` / `11月26日 周四，16 条`, zero middle dots) styled to prevent wrapping past 2 lines on `320px`/`375px` screens; explicit idle, busy, failed, and end-of-feed captions. | `--raised` / `--surface` hairline control; `--warn` ring on failure. | `140ms` border emphasis and restrained `:active` press; `0.8s` spinner only while busy; `300ms` calm `8px` rise on newly appended `.day.fresh`. | No infinite scroll surprises, no 3–4 line mobile button wrap, no decorative bounce, no middle-dot strings. |
| **Archive** (`/archive.html`) | Months newest first; recent 40 editions with tabular date, lead headline (bilingual in `对照` mode), separate story count and missing-source span (no middle dots), and a CSS-masked inline SVG trailing chevron; older editions separated below under a sentence-case `Earlier` / `更早` caption. Page `<title>` uses colon separator (`Cicada: All editions`). | Same Ribbon hairline `--surface` / `--sunk` tokens. | `140ms` `3px` nudge on trailing SVG chevron and synchronized headline accent shift. | No glued Unicode arrows (`→`), no em dashes in titles, no middle-dot strings, no cramped pill collision. |
| **Operator console** (`apps/console/`) | Two-zone `max-w-6xl` workbench (`Instrument Sans`, `Figtree`, `JetBrains Mono`; max 3 weights `400/500/600`; skip link + Cicada mark header) keeping CLI-parity wording, Temporal polling, server actions, and all `data-testid` hooks. **Home (`/`)** pairs a sticky left Today's Edition Triage Desk (`0.92fr`) with a roomier hairline-ruled Recent Editions Ledger (`1.25fr`, `≥ 48px` rows, tabular dates, non-wrapping sentence-case status/stage pills at `375px`, `<dl>` live evidence, inline SVG chevrons, plain operator copy without em dashes or `"unlock"`). **Edition Audit Desk (`/editions/[date]`)** pairs a bilingual sticky left story index rail (`17rem`, EN + truncated ZH headlines, collapsible `<details>` on mobile) with a hairline-divided audit stream featuring side-by-side EN/中文 summary comparison (`xl:grid-cols-2`), visible `:target` / `:focus-visible` jump landing, `<dl>` vocabulary/source lists, and an idle secondary `Deep dive` pill expanding into an enclosed `bg-paper-2` well with `<dl>` Stage/Tools/Steps strips when active or saved. | Unified Ribbon tokens in Tailwind v4 `@theme static` (`apps/console/app/tokens.css`: `paper`, `paper-2`, `paper-3`, `panel-hi`, `sunk`, `ink`, `ink-2`, `muted`, `rule`, `rule-strong`, `accent`, `accent-soft`, `accent-ink`, `focus`, `status-ok/warn/err`) with automatic `two-in-the-morning` dark mode and `@layer base` (`apps/console/app/base.css` + `globals.css`) enforcing `overflow-x: clip`, balanced headings, and instant `:focus-visible`. | `300ms` GPU-composited `transform: scaleX(...)` progress bar (`origin-left transition-transform`) + `140ms` button/status transitions + explicit `:active` / `:disabled` states, all with `motion-reduce:transition-none`. | No `transition-all`, no `transition-[width]`, no stock Tailwind `zinc`/`blue`/`green`/`red`/`amber` classes, no card-in-a-card Deep Dive boxes, no glued arrows (`→`/`←`), no middle-dot strings, no broken `375px` badge wrapping. |
| **Pipeline & architecture figures** (`docs/overhaul-pipeline.svg`) | Numbered left-to-right tracks with explicit stage captions, model footer (`MiniMax (both languages)`), and clear reading order. | Shares Cicada's Ribbon `dawn` warm paper (`#f8f5ef` canvas, `#fdfbf7` surface, `#1a1714` ink, `#5c554c` muted, `#ded8cc` rule, `#8f4300` accent, `#f3e7d4` wash), machined ink-slate audio deck (`#141b28` with `#f2efe9` ink & `#eab56c` accent), and full `@media (prefers-color-scheme:dark)` `two-in-the-morning` parity (`#0b101d` canvas, `#111829` surface, `#edeae2` ink, `#95a0b8` muted, `#253048` rule, `#eab56c` accent, `#27231e` wash). | Static SVG (clear without motion). | No orphaned palettes, no purple-plum deck gradients, no pure `#000`/`#fff` fills, no out-of-date component captions. |

### Native platform equivalents and fallbacks

Before any library is considered, check the native equivalent first. Current
status (adoption beyond this list is an owner decision, not settled here):

| Need | Native option | Status / fallback |
|---|---|---|
| Page/day transitions | View Transitions API | Not adopted; appended days use one `.fresh` arrival, full navigation otherwise. |
| Scroll-linked reveal/progress | CSS scroll-driven animations (`animation-timeline`) | Not adopted; `IntersectionObserver` drives the day bar, no scroll-reveal of news. |
| Interruptible/flip animation | WAAPI (`element.animate`) + FLIP | Not adopted; CSS transitions cover current state changes. |
| Enter/exit of dialogs/menus | `@starting-style`, Popover API | Not adopted; `<dialog>`/`<details>` with keyframe entrances, immediate exits. |
| Conditional styling | `:has()`, `light-dark()`, `color-mix()`, `backdrop-filter` | In use; `@supports not selector(:has(a))` keeps both languages visible. |
| Forced colors / print | `forced-colors` media query, print stylesheet | Selected controls get outlines in forced-colors; print hides chrome and flattens cards. |

## 4. Evaluation of the 15 toolkit references

**Status: pending Lily's review.** The verdicts below are the author's
evaluation, not a settled standard; Lily's view on the animation-library
choices is still outstanding, and Matter.js in particular needs explicit
alignment with its adoption for The Logjam physics diagram elsewhere (a
different surface from this reading site). Size figures are rough
order-of-magnitude estimates without pinned versions; treat them as such.
The reading-site constraints below (page-weight ceiling, CSP, no-JS) bind
the reading site; the console and diagrams have their own budgets.

Reference post: *"A Design Polish Toolkit for Building Your Own Website"* (AganAI;
notes 16 tools, lists 15; the 16th is not named in the post). Evaluated against Cicada's concrete constraints: strict
CSP (no inline script/style, zero external hosts), progressive enhancement without
JavaScript, WCAG AA across three themes, and a **30.5 KB gzipped** total first-visit
ceiling (measured 30.1 KB) for HTML + CSS + all scripts (`packages/core/test/site.test.ts`).

| Group | Tools from the post | Concrete fit for Cicada | Decision |
|---|---|---|---|
| **Timeline & physics animation engines** | GSAP, Anime.js, Motion, Theatre.js | Already covered in this week's tooling review. Built for complex timeline choreography, keyframe authoring, or React spring trees; runtime alone (10–35+ KB gz) would blow past our entire page budget while solving none of our editorial layout/caption issues. | **Do not adopt.** Keep the discipline (unified easing curve and 3-tier timing scale) in CSS tokens (`0 KB` JS). |
| **Page transitions & scroll reveal** | Barba.js, AOS | Barba adds a PJAX router (~7 KB gz), whereas Cicada already appends days in-place via `fetch` + `DOMParser` (`app.js`) and intentionally falls back to full navigation for Cloudflare Access renewal and zero-JS use. AOS fades elements on scroll, which slows news scanning and reads as generic template motion. | **Do not adopt.** Use `IntersectionObserver` for functional scroll context (`.dbar` date handoff) and one restrained `.fresh` arrival for appended days. |
| **3D, WebGL, 2D canvas, generative & physics** | Three.js, React Three Fiber, PixiJS, Paper.js, p5.js, Matter.js | Built for 3D scenes, GPU sprites, vector canvas editors, generative visuals, and rigid-body physics. None serves a text-first news briefing or static documentation diagrams. | **Do not adopt.** Revisit only if a future feature introduces a genuine interactive data visualization (e.g., an explorable story-cluster map) where canvas or physics clarifies relationships that static layout cannot. |
| **Vector animation, carousels & text effects** | Lottie, Swiper, Typed.js | Lottie's player runtime exceeds our remaining gzipped headroom for a handful of UI icons. Swiper solves carousels, which we explicitly rejected in favour of scannable lists and native horizontal-scroll chips. Typed.js animates text character-by-character, directly harming reading speed. | **Do not adopt.** Use inline SVG mask glyphs + CSS transitions (`~0.1 KB`), native CSS scroll chips, and static scannable typography. |

**Proposed toolchain (pending the review above):** Native CSS custom-property tokens, CSS transitions &
keyframes with `prefers-reduced-motion`, native `<details>` + `<dialog>`,
`IntersectionObserver`, minimal zero-dependency progressive-enhancement JS
(`boot.js`, `app.js`, `player.js`), and token-aligned SVG for architecture figures.

# Visual and motion principles (2026-12)

A reusable specification for every visual surface and figure in Cicada: the reading
site (`packages/core/src/site/`), the operator console (`apps/console/`), and the
architecture diagrams (`docs/`). Built on the decisions in
[`next-phase-ui-plan.md`](next-phase-ui-plan.md).

## 1. Core perspective: craft over toolchain size

A website feels generic or AI-assembled when effects substitute for editorial
judgment: floating hover lifts on static cards, unaligned vertical voids, curved
border-shadow artifacts, mismatched surface washes, and abrupt modal snaps. Adding
a larger animation engine does not solve any of those constraints; each figure still
needs deliberate rules for **layout, color, captions, and timing**.

Every visual choice in this project follows four rules:

1. **Hierarchy before ornament.** Alignment, measure (`.tx` capped at `42rem` inside a `76rem` page), spacing rhythm,
   and contrast carry structure. Surfaces stay quiet so headlines, first-sentence
   teasers, and "Why it matters" takeaways carry attention.
2. **One token system across figures.** Cool neutral paper/slate surfaces, one warm
   amber editorial accent (`#a14600` light / `#ffb35c` dark), one deep deck palette
   for audio, and accessible per-topic ink colours (`≥ 4.5:1` WCAG AA, gated by
   `packages/core/test/site-themes.test.ts`). Warm Reading (`paper`) theme harmonizes
   every accent to parchment and espresso rather than leaking cool tints.
3. **Motion must answer a user question.** An animation is kept only when it
   clarifies one of four things:
   - *Spatial origin / layering* — where a sheet, menu, or appended day came from.
   - *State change* — story expand/collapse, active tab or topic, play/pause, busy
     versus failed load, read state.
   - *Scroll or playback position* — the sticky day bar revealing the date when its
     heading scrolls out of sight; the active transcript line handoff.
   - *Input acknowledgement* — restrained tactile response on primary controls.
4. **Restraint by default.** Never animate cards upward on hover (`translateY` lift
   on news cards is decorative noise), never hide news behind scroll-reveal fades,
   never loop decorative effects, and respect `prefers-reduced-motion: reduce` on
   every transition and keyframe.

## 2. Shared motion grammar

| Token | Value | Use |
|---|---|---|
| `--ease` | `cubic-bezier(.22, 1, .36, 1)` | Swift departure, calm settle; zero spring overshoot or bounce. |
| `--t-fast` | `140ms` | Direct manipulation: tab/chip highlight, disclosure chevron rotation, hover hairline, theme menu settle, archive arrow nudge, tactile button press. |
| `--t-med` | `220ms` | Layer and disclosure transitions: story body reveal, sticky day bar date handoff, mini-player dock/hide, full player sheet and backdrop, active transcript turn handoff. |
| `--t-slow` | `300ms` | Structural arrivals and progress: appended previous day settling into the feed, console progress-bar width update. |

- **Reduced motion (`prefers-reduced-motion: reduce`):** All keyframe arrivals and
  transitions are disabled; state changes are immediate and unambiguous.
- **No `transition: all`:** Every transition names the exact CSS properties it
  animates (`opacity`, `transform`, `color`, `background-color`, `border-color`,
  `box-shadow`, or `width` on the console progress bar).

## 3. Figure-by-figure visual and motion specification

| Figure / surface | Layout & captions | Color & surface | Purposeful motion | Restrained / disallowed |
|---|---|---|---|---|
| **Masthead & controls** (`page.ts`, `styles.ts`) | Slim sticky bar (`3.5rem`); archive link, 3-way language tabs (`EN / 中文 / 对照`), theme menu (`<details>`, not the Popover API). It auto-closes on pointer choice while staying open for keyboard arrow traversal. | Translucent `--bg` with hairline `--line`; raised pill for active tab. | `140ms` tab pill & icon hover; `140ms` subtle downward settle on theme menu open. | No masthead shrink/bounce on scroll. |
| **Sticky day bar** (`.dbar`) | Sticks below masthead; bleeds edge-to-edge (`--p`) on phone/tablet and aligns flush with the card column on desktop; names weekday + `Latest` badge; reveals date the instant `.dh` scrolls out of view (`IntersectionObserver` on `.dh`), plus `↑` jump-back pill on older days. | Translucent `--bg`; hairline bottom edge appears only in `.past`. | `220ms` opacity + `4px` rise on `.dd` date handoff; smooth scroll back up when reduced motion is off. | No ragged side gaps on tablet, no overhang past cards on desktop, no abrupt `display:none` flash. |
| **Top stories grid** (`.top`: lead + 2 featured) | Desktop `1.55fr / 1fr`; lead headline, summary, and `"Why it matters"` flow cleanly from the top aligned with the right column (no middle void separating takeaway from summary in bilingual mode). Expanding the lead shifts featured cards to `1fr 1fr` and arranges the lead's body + source/language rail in two editorial zones; expanding a featured card opens **in place** with `.top` `align-items: start` on tablet and desktop so sibling cards never stretch into blank slabs. Switching global language tabs clears stale per-story alternate-language toggles. | Matte `--raised` card with `1px` `--line`; lead carries a crisp `3px` top editorial rule and a category-gradient surface tint (warm `--accent` in Reading theme). `"Why it matters"` (`.wt` and `.why`) shares one flat `3px` left border on `--wash` with crisp `2px` left corners (no curved `(` inset-shadow artifact). | `140ms` headline colour on hover/focus + disclosure chevron rotation (`180deg`); `220ms` opacity + `4px` settle on expanded `.b`. Hover darkens hairline and headline ink without lifting the card. | No `translateY(-2px)` card hover float; no `15%` magenta radial glow on warm paper; no empty stretched sibling slabs. |
| **More stories & Headlines only** (`.more`, `.brief`) | Phone: single-surface list with category squircles (`40px`) or dots (`8px`). Wider screens: two equal columns, expanding **in place** (`align-items: start` while any item is open) so sibling rows do not stretch into blank slabs. Kicker wraps gracefully before truncating publisher names. | `--raised` cards (`.more`) and quieter `--surface` container (`.brief`). | Same chevron rotation + `.b` reveal as Top stories. | No column teleportation or card hover bounce. |
| **Listen card, mini-player & transcript sheet** (`.lc`, `.mini`, `.pp`) | Listen card sits beside the day heading (compact `44px` play button at `≤ 360px` so duration stays on one line). Mini-player docks at bottom when active, hides speed toggle on phones (`< 40rem`, where speed stays one tap away in `#panel`) so the track title keeps room alongside `−15`, play, `+15`, and `×` dismiss; hides smoothly while `#panel` modal is open; dismissing pauses playback, clears the dock, and resets `mediaSession`. Transcript turns carry a flat `3px` left accent bar with balanced scroll padding. | Deep `--deck` gradient with restrained studio elevation (`inset 0 1px 0` bevel); warm espresso in Reading theme. | `220ms` dock entrance on `#mini` (dismiss is immediate so focus/playback settle at once; dock fades only under `#panel`); `220ms` sheet rise + backdrop fade on `#panel`; `220ms` highlight transition between active transcript turns; `140ms` tactile press on `.play` and hover feedback on transport buttons. | No pulsing glow rings, no persistent undismissible dock, no modal/dock overlap. |
| **Feed continuation** (`.older`, `.load`) | Real link to previous edition (works without JS); explicit idle, busy, failed, and end-of-feed captions. | `--raised` button surface; `--warn` ring (`box-shadow`) on failure. | `140ms` state/hover border emphasis and restrained `scale(.99)` press; `0.8s` spinner only while busy; `300ms` calm `8px` rise on newly appended `.day.fresh`. | No infinite scroll surprises; no decorative bounce. |
| **Archive** (`/archive.html`) | Months newest first; recent 40 editions with date badge, lead headline (bilingual in `对照` mode), story count, missing-source caption, and subtle `→` affordance; older editions separated cleanly below with a quiet caption (`Earlier` / `更早` / `Earlier · 更早` by language mode) and breathing room. | Same `--raised` / `--sunk` tokens. | `140ms` `3px` nudge on trailing `→` and synchronized headline accent shift. | No cramped pill collision against the month card. |
| **Operator console** (`apps/console/`) | Intentionally simple, CLI-parity wording, no new buttons, tabular numerals for dates, counts, and percentages across index and edition detail pages. | Unified neutral zinc surface palette (`@layer base` in `globals.css` so dark mode pairs `zinc-950` canvas cleanly with `zinc-900` cards) plus status-coded semantic pills (`published` green, `draft` amber, `rejected` red). | `300ms` `width`-only progress bar transition + `140ms` status colour transition, both `motion-reduce:transition-none`. | No `transition-all`, no decorative dashboards, no unlayered background clashes. |
| **Pipeline & architecture figures** (`docs/overhaul-pipeline.svg`) | Numbered left-to-right tracks with explicit stage captions, model footer, and clear reading order. | Shares Cicada's cool-neutral, deck-navy, and warm-amber tokens with full `@media (prefers-color-scheme: dark)` parity. | Static SVG (clear without motion). | No orphaned palettes or out-of-date component captions. |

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

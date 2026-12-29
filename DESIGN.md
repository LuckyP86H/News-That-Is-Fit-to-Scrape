# Design: Cicada

The locked system. Every Hallmark run reads this first and pages share it. Change it on purpose; the file is the rule.

## System

- **Brand:** `Cicada` (`packages/core/src/brand.ts` — identical in English and Chinese; console header uses `Cicada Console`).
- **Theme:** Ribbon (`dealt 3/3`, `v2.0.0`) · **Posture:** `restrained`.
- **Axes:** warm paper (`dawn`) / parchment (`paper`) / blue-black night (`two-in-the-morning`) · upright display grotesk (`400`/`500`) · locked warm-amber editorial signal.
- **Surfaces:**
  - `apps/site` (`packages/core/src/site/styles.ts`): Genre `editorial` · Shape `broadsheet` (Hero: `Banner`) · Modes `light` + `reading` + `dark`.
  - `apps/console` (`apps/console/app/tokens.css`, `base.css`, `globals.css`): Genre `modern-minimal` · Shape `app screen` · Modes `light` + `dark`.

### Brand & Material Invariants

1. **Cicada wing mark (immutable):** `viewBox="0 0 32 32"` silhouette with two wings (`path d="M12 11C4 13 3 22 8 29c4-3 5-10 4-18zM20 11c8 2 9 11 4 18-4-3-5-10-4-18z"`) in warm amber signal (`--glow` on site, `fill-accent` on console) and head/body (`circle cx="16" cy="7" r="3.5"`, `ellipse cx="16" cy="19" rx="3" ry="8"`) in primary ink (`--ink` / `fill-ink`). Pre-rendered PNG variants (`apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `tab-light.png`, `tab-paper.png`, `tab-dark.png` in `packages/core/src/site/icons.ts`) are never altered.
2. **Unified Ribbon material:** Warm Dawn off-white paper (Light), warm Parchment (Reading, site only), and Two-in-the-morning blue-black night (Dark), anchored by one locked warm-amber signal hue (`#8f4300` / `oklch(46.5% 0.122 51.7)` light; `#7b390c` reading; `#eab56c` / `oklch(80.6% 0.11 74)` dark).
3. **Hairline ladder & machined studio deck:** Structure comes from crisp `1px` hairlines and ~2.5–3% lightness steps across surfaces, paired with a machined dark ink-slate studio audio deck (walnut in Reading). Zero pure `#000`/`#fff` literals, zero raw color literals outside token declarations, and zero purple-to-blue gradients.

---

## Tokens

`packages/core/src/site/styles.ts` (`:root`) and `apps/console/app/tokens.css` (`@theme static` + `:root`) are the executable sources of truth. All values below are verbatim from source.

### Site Color Palette (`packages/core/src/site/styles.ts`)

| Token | Light (`dawn`) | Reading (`paper`) | Dark (`two-in-the-morning`) | Role |
|---|---|---|---|---|
| `--bg` | `#f8f5ef` | `#f1e8d6` (`--p0`) | `#0b101d` | Page canvas |
| `--surface` | `#fdfbf7` | `#f8f2e4` (`--p1`) | `#111829` | Sheet / primary surface |
| `--raised` | `#fefcf8` | `#fcf8ee` (`--p2`) | `#161f33` | Active tab / popover menu |
| `--sunk` | `#ede8de` | `#e6dac2` (`--p3`) | `#1c273f` | Tab track / date tile / source chip |
| `--ink` | `#1a1714` | `#241b11` (`--p4`) | `#edeae2` | Headlines & primary UI ink |
| `--text` | `#35302a` | `#3c3021` (`--p5`) | `#c8cdd9` | Body prose & teasers |
| `--muted` | `#5c554c` | `#60503b` (`--p6`) | `#95a0b8` | Metadata, dates, secondary copy |
| `--line` | `#ded8cc` | `#d9cbb0` (`--p7`) | `#253048` | `1px` editorial hairline |
| `--line-strong` | `#c2b9aa` | `#bfa985` (`--p8`) | `#374666` | Section rule & control border |
| `--accent` | `#8f4300` | `#7b390c` (`--p9`) | `#eab56c` | Amber editorial signal & focus ring |
| `--on-accent` | `#fdfbf7` | `#fcf8ee` (`--p2`) | `#1a1308` | Ink on filled `--accent` |
| `--wash` | `#f3e7d4` | `#eadcc0` (`--pb`) | `#27231e` | "Why it matters", selection, active row |
| `--warn` | `#8a4200` | `#7a3e00` (`--pc`) | `#f0be74` | Missing source / degraded notice |
| `--shade` | `#1a171414` | `#1a171414` | `#0b101d00` | Subtle tab shadow (off in dark) |

> Under `@media (prefers-contrast: more)`, `--muted`, `--text`, `--line`, and `--line-strong` lock to `var(--ink)`, and `--deck-muted` locks to `var(--deck-ink)`.

### Site Machined Studio Audio Deck & Overlays (`packages/core/src/site/styles.ts`)

| Token | Light & Dark | Reading (`paper`) | Role |
|---|---|---|---|
| `--deck` | `linear-gradient(130deg,#111723,#161f2f 55%,#1c273b)` | `linear-gradient(130deg,#261c13,#312419 55%,#3d2d1f)` (`--pe`) | Listen card & player sheet header |
| `--deck-solid` | `#141b28` | `#2d2117` (`--pf`) | Docked mini-player surface |
| `--deck-ink` | `#f2efe9` | `#fbf5e8` (`--pg`) | Deck primary ink |
| `--deck-muted` | `#b8c2d6` | `#dcc8a7` (`--ph`) | Deck captions & timestamps |
| `--glow` | `#eab56c` | `#eab56c` | Play fill, progress bar, deck focus, brand wings |
| `--on-glow` | `#1a1308` | `#1a1308` | Play glyph on `--glow` |
| `--d1` / `--d2` | `#f2efe91f` / `#f2efe938` | `#f2efe91f` / `#f2efe938` | Inset top bevel & ghost fill / border & hover |
| `--d0` / `--bd` | `#0b101d70` / `#0b101db8` | `#0b101d70` / `#0b101db8` | Deck/menu shadow / `<dialog>::backdrop` scrim |
| `--fbg` / `--fink` | `#4a1f14` / `#fde8e1` | `#4a1f14` / `#fde8e1` | Audio failure banner surface / ink |

### Site Topic Ink Pairs (`packages/core/src/site/styles.ts`)

Reading sets `color-scheme: light`, so all 7 topic inks take their light values on parchment and remain gated at `>= 4.5:1` across all 3 themes.

| Token | Light & Reading | Dark | Topic |
|---|---|---|---|
| `--cat-models` | `#4f379e` | `#c2b3ff` | Models |
| `--cat-agents` | `#0c6166` | `#74d4da` | Agents |
| `--cat-infrastructure` | `#854708` | `#f0b873` | Infrastructure |
| `--cat-products` | `#1b569e` | `#94c2ff` | Products |
| `--cat-research` | `#8e2864` | `#f4a2cf` | Research |
| `--cat-policy` | `#a3261f` | `#ffa39b` | Policy |
| `--cat-business` | `#456110` | `#bed982` | Business |
| `--cat` (default) | `var(--muted)` | `var(--muted)` | Other / fallback |

### Console Palette & Semantic Status Pairs (`apps/console/app/tokens.css`)

Defined inside Tailwind v4 `@theme static` (light) and `@media (prefers-color-scheme: dark)` (`:root`):

| Token | Light (`dawn`) | Dark (`two-in-the-morning`) | Role |
|---|---|---|---|
| `--color-paper` | `oklch(97.3% 0.009 82)` | `oklch(17.5% 0.028 267.4)` | Canvas (`bg-paper`) |
| `--color-paper-2` | `oklch(94.8% 0.011 82)` | `oklch(21.1% 0.035 266.4)` | Header, ledger, well (`bg-paper-2`) |
| `--color-paper-3` | `oklch(91.8% 0.014 82)` | `oklch(24.1% 0.041 265)` | Row hover, active secondary (`bg-paper-3`) |
| `--color-panel-hi` | `oklch(96.2% 0.009 82)` | `oklch(22.6% 0.036 266)` | Switchboard top gradient stop (`from-panel-hi`) |
| `--color-sunk` | `oklch(88.8% 0.016 82)` | `oklch(27.5% 0.047 264.7)` | Progress track, code chip, neutral pill (`bg-sunk`) |
| `--color-ink` | `oklch(20.7% 0.008 67.4)` | `oklch(93.7% 0.011 89.7)` | Primary text (`text-ink`) |
| `--color-ink-2` | `oklch(31.2% 0.013 72.4)` | `oklch(84.8% 0.018 267.8)` | Body & summary text (`text-ink-2`) |
| `--color-muted` | `oklch(44% 0.017 74.2)` | `oklch(70.5% 0.037 265.9)` | Labels, counts, index numbers (`text-muted`) |
| `--color-rule` | `oklch(85.2% 0.017 82)` | `oklch(31.1% 0.046 265)` | `1px` hairlines (`border-rule`, `divide-rule`) |
| `--color-rule-strong` | `oklch(75.5% 0.022 80)` | `oklch(39.6% 0.058 264.6)` | Emphasized borders & link underlines |
| `--color-accent` | `oklch(46.5% 0.122 51.7)` | `oklch(80.6% 0.11 74)` | Primary CTA, active links, wings (`bg-accent`) |
| `--color-accent-ink` | `oklch(98.9% 0.006 84.6)` | `oklch(19.2% 0.023 78.3)` | Ink on filled CTA (`text-accent-ink`) |
| `--color-accent-soft` | `oklch(90.4% 0.034 79.5)` | `oklch(25.9% 0.011 73.4)` | Selection, running badge, today tint (`bg-accent-soft`) |
| `--color-focus` | `oklch(46.5% 0.122 51.7)` | `oklch(80.6% 0.11 74)` | Focus ring (`outline-focus`) |
| `--color-status-ok` | `oklch(40.5% 0.091 154.9)` | `oklch(81.3% 0.119 156.5)` | `published`, `exported`, Approve fill |
| `--color-status-ok-bg` | `oklch(90.8% 0.024 157.9)` | `oklch(26.2% 0.037 159.6)` | OK badge & outcome well |
| `--color-status-warn` | `oklch(44.5% 0.11 59)` | `oklch(83.1% 0.108 76.1)` | `draft`, `awaiting-approval`, `retrying`, `no worker`, `waiting-for-wake` |
| `--color-status-warn-bg` | `oklch(90.6% 0.035 80.7)` | `oklch(26.1% 0.031 74.4)` | Warn badge & degraded notice well |
| `--color-status-err` | `oklch(45% 0.158 28.4)` | `oklch(80.5% 0.111 25.2)` | `rejected`, `failed`, `unreachable`, Reject action |
| `--color-status-err-bg` | `oklch(90.5% 0.028 24.8)` | `oklch(24.5% 0.045 18.7)` | Error badge, alert & Reject surface |

### Machined Elevation Tokens

Dark mode disables drop shadows completely; depth comes strictly from stepped surface lightness and subtle `1px` inset top sheen.

```css
/* apps/console/app/tokens.css — Light (dawn) */
--edge-light: inset 0 1px 0 oklch(99.2% 0.005 82 / 0.65);
--shadow-part:
  inset 0 1px 0 oklch(99.2% 0.005 82 / 0.35),
  0 1px 0 oklch(20.7% 0.008 67.4 / 0.14),
  0 6px 14px -4px oklch(20.7% 0.008 67.4 / 0.12);
--shadow-panel:
  inset 0 1px 0 oklch(99.2% 0.005 82 / 0.7),
  0 1px 0 oklch(20.7% 0.008 67.4 / 0.1),
  0 12px 24px -10px oklch(20.7% 0.012 67.4 / 0.12);

/* apps/console/app/tokens.css — Dark (two-in-the-morning, drop shadows off) */
--edge-light: inset 0 1px 0 oklch(95% 0.01 265 / 0.07);
--shadow-part: inset 0 1px 0 oklch(95% 0.01 265 / 0.08);
--shadow-panel: inset 0 1px 0 oklch(95% 0.01 265 / 0.06);
```

- **Site elevation (`styles.ts`):** Active language tab uses `0 1px 2px var(--shade), 0 0 0 1px var(--line)` (`--shade` is `#0b101d00` in dark); `.lc` listen card uses `0 8px 18px -10px var(--d0), inset 0 1px 0 var(--d1)`; `.mini` dock uses `0 -6px 20px -6px var(--d0), inset 0 1px 0 var(--d1)`; `.menu fieldset` uses `0 12px 24px -8px var(--d0)`.

### Spacing, Geometry, Radii & Z-Layers

- **4px spacing scale:** All spacing snaps to `4px` steps (`4, 8, 12, 16, 20, 24, 32, 40, 48, 64px` on site; Tailwind v4 `0.25rem = 4px` scale in console).
- **Layout containers:**
  - Site: `.w` max-width `76rem` (`--p: 16px` phone, `24px` at `>=40rem`, `32px` at `>=64rem`); `.tx` prose measure `65ch` (`42rem` inside expanded lead); `--mast-h: calc(4rem + 1px)`; `.mini`/`.pp` max-width `44rem`.
  - Console: `--container: 72rem` (`max-w-6xl`, `px-6`), `--rule-hair: 1px`, `--tracking-display: -0.025em`.
- **Radii:**
  - Site: `4px` (badges, active tab inner pill, source links, notices, focus rings, `.wt`/`.why` right corners `0 4px 4px 0`), `6px` (buttons, tab shell, menu rows, archive date tiles, skip link), `12px` (`.lc`, `.load`, `.menu fieldset`, `.mini`, `.pp`), `50%` (`.play`, `.sp`, `.ar`, `.x`).
  - Console: `--radius-card: 12px`, `--radius-part: 8px`, `--radius-pill: 999px` (`rounded-sm` for inline `<code>`).
- **Z-Layers:**
  - Site: `15` `.dbar` (sticky day bar) · `20` `.mast` (sticky masthead) · `25` `.mini` (bottom mini-player dock) · `30` `.menu fieldset` (theme menu) · `40` `.skip` (skip link) · native `<dialog class="pp">` top layer (hides `.mini` via `body:has(.pp[open])`).
  - Console: Normal flow sticky regions (`lg:sticky lg:top-8` switchboard, `lg:sticky lg:top-6` story index); skip link at `focus:z-50`.

---

## Typography & Weight Discipline

### `apps/site` — Zero-Web-Font System Stack

- **Hard constraints:** Strict CSP (`font-src 'self'`; `style-src 'self'`; zero external hosts; zero `@font-face url()` — only inline SVG mask data URIs) and `30.5 KB` gzipped first-visit page budget.
- **Stacks (`styles.ts`):**
  - `--sans: ui-sans-serif, system-ui, "Segoe UI Variable", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", sans-serif`
  - `--display: var(--sans)`
  - `--serif: ui-serif, Georgia, Charter, serif` (Reading theme `.tx` only: `1.12rem / 1.75`)
  - `--serif-zh: "Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", "Noto Serif SC", serif` (Reading theme `.tx:lang(zh-Hans)` only: `line-height: 1.9`)
- **Weight discipline (strictly 3 running weights: `400`, `500`, `600`):**
  - Display date & archive heads (`h1`, `h2`, `.month h2`) are upright `400` (`letter-spacing: -.03em`, `font-synthesis: none`, `text-wrap: balance`).
  - Story heads and UI labels (`.brand span`, `.lead h4`, `.feat h4`, `.row h4`, `.brief .row h4`, buttons, tabs, chips) use `500`.
  - `600` is reserved for section heads (`.mh h3`), `b`/`strong`, active tab/chip states, `Latest` pill, `"Why it matters"` caption, and player headings/controls.
  - CJK prose uses `:lang(zh-Hans)` with `text-autospace: normal`, `letter-spacing: 0` on display heads, and `1.85` line-height (`1.9` in Reading serif). Tabular figures (`font-variant-numeric: tabular-nums`) apply to all counts, dates, and durations.

### `apps/console` — Paired Editorial Grotesk + Technical Outlier

- **Stacks (`apps/console/app/layout.tsx` & `tokens.css` via `next/font/google`, `display: 'swap'`):**
  - `--font-display`: `Instrument Sans` (`400`, `500`, `600`) → `var(--font-instrument-sans), ui-sans-serif, system-ui, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`
  - `--font-body`: `Figtree` (`400`, `500`, `600`) → `var(--font-figtree), ui-sans-serif, system-ui, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`
  - `--font-mono`: `JetBrains Mono` (`400` only) → `var(--font-jetbrains-mono), ui-monospace, monospace` — **outlier face strictly for `<code>`, ISO edition dates, and workflow identifiers**.
- **Utility discipline:** Use Tailwind v4 `@theme static` semantic utilities exclusively (`bg-paper*`, `bg-sunk`, `text-ink*`, `text-muted`, `border-rule*`, `bg-accent*`, `text-status-*`, `bg-status-*-bg`, `rounded-card/part/pill`, `shadow-part/panel`). **Zero** stock Tailwind color palette classes (`zinc`, `slate`, `gray`, `blue`, `green`, `red`, `amber`, etc.).

---

## Controls

- **Console Primary (`Run now`, `Approve`):** Filled `bg-accent` or `bg-status-ok` (`text-accent-ink`) · `rounded-pill` (`999px`) · `min-h-11` (`44px`) · `shadow-part` · `hover:opacity-90` · `active:translate-y-px` · `disabled:opacity-55`.
- **Console Destructive Secondary (`Reject`):** `border-status-err bg-status-err-bg text-status-err` (inverts to `bg-status-err text-accent-ink` on hover) · `rounded-pill` · `min-h-11` · `shadow-part`.
- **Console Neutral Secondary (`Back to today`, idle `Deep dive`):** `border-rule bg-paper-2 text-ink` (`hover:border-rule-strong hover:bg-paper-3`) · `rounded-pill` · `min-h-10`/`min-h-11` · `shadow-part`.
- **Site Primary & Secondary:** Lit circular `.play` (`48px`, `44px` at `<=25rem`, `56px` in sheet, `--glow` / `--on-glow`); hairline secondary controls (`.script`, `.alt`, `.up`, `.from a`, `.dates a`) with `44px` minimum hit targets and `active:translateY(1px)` press feedback.

---

## Motion

- **Character:** `calm` — swift departure, calm settle, zero overshoot, zero decorative hover lifts (`translateY(-2px)` on story items is forbidden), zero scroll-reveal opacity hiding of news.
- **Shared Tokens (identical in `styles.ts` and `tokens.css`):**

| Token | Value | Use |
|---|---|---|
| `--ease` | `cubic-bezier(.22, 1, .36, 1)` | All transitions and keyframe arrivals |
| `--t-fast` | `140ms` | Direct manipulation: tabs, chips, chevrons, hover hairlines, theme menu open, button feedback |
| `--t-med` | `220ms` | Disclosures & layers: `.b` story reveal, `.dbar` date handoff, `.mini` dock, `.pp` sheet & backdrop, transcript turn handoff |
| `--t-slow` | `300ms` | Structural arrivals & progress: `.day.fresh` append, console progress bar GPU `scaleX` |

- **Reduced motion:** Site gates all transitions/keyframes under `@media (prefers-reduced-motion: no-preference)`. Console enforces `@media (prefers-reduced-motion: reduce)` (`0.01ms` duration, `1` iteration, `scroll-behavior: auto`) plus `motion-reduce:transition-none` on interactive classes.
- **GPU-only & explicit properties:** Never use `transition: all` or `transition-[width]`. Animate `transform`, `opacity`, and explicit paint properties only; keep `:focus-visible` outlines instant.

---

## Surface Patterns & Skill Governance

### `apps/site` — Editorial Broadsheet Patterns

1. **Masthead & Topic Desk Strip:** Sticky `4rem` translucent `.mast` with Cicada mark, archive link, zero-JS radio language tabs (`EN / 中文 / 对照`), and `<details>` theme menu (`Auto / Light / Reading / Dark`); flat hairline `.topics` strip with `2px` bottom rule and `14px` SVG-mask topic glyphs.
2. **Frontispiece & Sticky Day Bar:** `.dbar` sticks beneath masthead (`--mast-h`), revealing `.dd` when `.dh` scrolls away (`IntersectionObserver`, visible without JS) and offering `.up` jump-back; `.dhead` pairs `.folio` (`Latest` + weekday), display `h2` date, tabular `.meta`, and `.listen` instrument.
3. **Hairline Lead + Featured (`.top`):** Desktop `1.55fr / 1fr` broadsheet front page — lead carries a `2px solid var(--lead-c)` top rule, right `1px` hairline, quiet `10%` `--cat` tinted topic tags (`.k b`, `4px` radius, `>= 5.0:1` AA contrast in all 3 themes), extended first-sentence `.dek`, and `.wt` (`Why it matters`, `3px` left accent border on `--wash`). Opening the lead expands it to `1/-1` (`42rem` prose + right action rail) and drops the 2 featured stories into `1fr 1fr` beneath; featured items expand in place (`align-items: start`) with zero stretched empty slabs.
4. **Center-Divided `More stories` (`.more`):** Single hairline column on phone; 2-column grid (`column-gap: 48px`) with `1px` center vertical rule (`.list::before`) at `>=40rem`, odd last story spanning `1/-1` cleanly, expanding in place.
5. **Single-Column `Headlines only` (`.brief`):** Compact single-column hairline ledger capped at `max-width: 46rem` (`500 .97rem`, `12px 0` rows) so headline-only items stay within comfortable editorial measure without two-column orphans.
6. **Machined Studio Audio Deck & Transcript Sheet:** `.lc` listen instrument, fixed bottom `.mini` dock (hides `.rate` below `40rem`, fades away when `.pp[open]` is open), and `<dialog class="pp">` transcript/chapter sheet with `3px` left active-turn highlight.

### `apps/console` — Task-First Operator Workbench Patterns

1. **Sticky Switchboard + Ledger (`/`):** `max-w-6xl` grid (`lg:grid-cols-[minmax(21rem,0.92fr)_minmax(0,1.25fr)]`) pairing the sticky Today's Edition switchboard (`from-panel-hi to-paper-2`, `shadow-panel`, human-readable sentence-case stage pill, GPU `scaleX` progress bar, hairline `<dl>` live evidence, gated `Run now` / `Approve` / `Reject` actions) with the hairline-divided Recent Editions ledger (`bg-paper-2`, `divide-y divide-rule`, `min-h-12` rows, `bg-accent-soft/45` highlight on today, mono dates, `EditionStatusBadge`, trailing chevron).
2. **Paired Bilingual Edition Audit Desk + Sticky Story Index (`/editions/[date]`):** Breadcrumb (`Today`), `Cicada: <date>` heading + status badge, hairline `<dl>` summary bar (`Stories`, `Saved deep dives`, optional `Unavailable today`), then `lg:grid-cols-[17rem_minmax(0,1fr)]` pairing a bilingual sticky left story index rail (showing EN + truncated ZH headlines, collapsible `<details>` on mobile) with hairline-divided `<article>` rows featuring aligned EN/中文 headlines, side-by-side EN/中文 summaries (`xl:grid-cols-2` with hairline divider), `<dl>` `Vocabulary 词汇`, inline `Sources`, and visible `:target` / `:focus-visible` jump landing.
3. **Idle Secondary Pill vs Active Enclosed Deep Dive Panel (`DeepDive`):** When idle (no running workflow, telemetry, message, or saved briefing), render only a standalone secondary `rounded-pill` button (`border-rule bg-paper-2`) directly in flow with no wrapper box. Once active, promote into an enclosed `rounded-part border border-rule bg-paper-2 px-4 py-3.5` well with inline `<dl>` Stage/Tools/Steps telemetry and top-ruled briefing prose.

### Complementary Skill Governance (Non-Overlapping Boundaries)

| Skill | Owns | Must Defer To |
|---|---|---|
| **Hallmark** (`/hallmark`) | Locked tokens (`DESIGN.md`, `tokens.css`, `styles.ts`), Ribbon material/surface grammar, and the 16-rule Floor (no `#000`/`#fff`, no un-tokenized colors, balanced headings, `overflow-x: clip`, no em-dash/mid-dot chrome, finish-review critique). | Reads `DESIGN.md` first (Step 0); surface exceptions amend `## Variants`, never local overrides. |
| **Taste** (`design-taste-frontend`) | Brief-specific art direction, plain direct editorial/operator copy (zero AI clichés or hype), aesthetic judgment, and local responsive browser inspection (`look.mjs` across viewports & themes). | Ribbon palette, typography, and token constraints locked here. |
| **UI/UX Pro Max** (`ui-ux-pro-max`) | Information architecture (IA), task-first workflow ergonomics, WCAG 2.2 AA accessibility (landmarks, ARIA, keyboard/focus, target sizes), and stack patterns (Tailwind v4 `@theme static`, React 19 / Next.js App Router). | Ribbon tokens and Hallmark Floor constraints. |

---

## Pre-Merge Verification Checklist

- [ ] **Contrast (WCAG 2.2 AA):** `>= 4.5:1` for all text, links, warnings, topic inks, and deck captions on every surface in Light, Reading (site), and Dark (`packages/core/test/site-themes.test.ts` green); `>= 3:1` for focus rings, borders, status indicators, and active controls.
- [ ] **Token hygiene:** Zero pure `#000`/`#fff` literals; zero color literals outside token blocks; zero stock Tailwind palette classes (`zinc`, `slate`, `blue`, `green`, `red`, `amber`, etc.) in `apps/console`.
- [ ] **Focus & keyboard:** Instant `:focus-visible` (`2px solid`, `outline-offset: 2px`, zero outline transition); skip link works on first Tab and lands visibly on `#main`; `focus-not-obscured` honored (`scroll-padding-top: calc(var(--mast-h) + 56px + env(safe-area-inset-top))` and `:root.listening` `scroll-padding-bottom: calc(104px + env(safe-area-inset-bottom))` on site; `scroll-mt-8` + visible `:target` / `:focus-visible` landing on console `#story-N`).
- [ ] **Targets & interactive states:** Touch targets `>= 44x44px` (`min-h-11`, `.tabs label`, `.up`) on mobile and primary controls; explicit `:hover`, `:active` (`translateY(1px)`), and `:disabled` (`opacity: 0.55; cursor: not-allowed`) states; no horizontal overflow (`overflow-x: clip`) at `320px`/`375px`.
- [ ] **Motion & GPU discipline:** `prefers-reduced-motion` disables transitions/animations cleanly; GPU-composited `transform`/`opacity` only (e.g. `scaleX` progress bar); zero `transition: all`, zero `transition-[width]`, zero hover card lift.
- [ ] **Zero-JS & progressive enhancement (`apps/site`):** Language tabs, theme switcher, topic filters, `<details>` stories, `.dd` date fallback, native `<audio>`, and previous-day link all operate with JS disabled (`@supports not selector(:has(a))` intact).
- [ ] **CSP, hygiene & page-weight ceilings (`apps/site`):** Strict `font-src 'self'` / `style-src 'self'` with zero external hosts, zero `@font-face url()`, and zero shipped process banners in minified CSS; first visit `< 112 KB` raw and `< 30.5 KB` gzipped; further day HTML `< 52 KB` raw and `< 13.5 KB` gzipped (`packages/core/test/site.test.ts` green).
- [ ] **Zero token drift:** `DESIGN.md` token tables match `packages/core/src/site/styles.ts` and `apps/console/app/tokens.css` verbatim (enforced by `site-design-system.test.ts` and `design-tokens.test.ts`).

---

## Variants

Approved system-level divergences (every page inherits Ribbon unless explicitly listed here):

1. **`apps/site` Reading (`paper`) theme & system fonts:** Adds warm parchment mode (`--p0`..`--ph`, walnut audio deck, system serif `.tx`) and uses zero-webfont system stacks to enforce strict CSP (`font-src 'self'`) and the `30.5 KB` gzipped first-visit budget.
2. **`apps/console` operator semantics:** Uses `Instrument Sans` + `Figtree` + `JetBrains Mono` (`next/font/google`), adds `status-ok`/`status-warn`/`status-err` semantic pairs, and applies machined light-mode `--shadow-part`/`--shadow-panel` elevation (shadows off in dark).
3. **Architecture SVG figures (`docs/overhaul-pipeline.svg`):** Uses the exact Ribbon Dawn (`#f8f5ef`) and Two-in-the-morning (`#0b101d` via `prefers-color-scheme: dark`) hex tokens plus ink-slate audio deck (`#141b28` / `#eab56c`) with zero motion.

---

## Exports

- **Site CSS source:** `packages/core/src/site/styles.ts`
- **Console Tailwind v4 tokens:** `apps/console/app/tokens.css`
- **Console base & entry CSS:** `apps/console/app/base.css`, `apps/console/app/globals.css`
- **Visual & motion specification:** `docs/design-and-motion-principles.md`

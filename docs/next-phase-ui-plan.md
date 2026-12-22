# Reading feed, podcast and console: decisions (2026-12)

Short on purpose: what was decided, why, and how it was checked. Sample data
for every check comes from `node apps/worker/scripts/sample-site.ts <dir>`
(45 invented editions, including thin, degraded and headline-only days),
served through the real Worker with `pnpm preview:site <dir>`.

## Reading site

**Problem.** The pages read like an e-book: serif body, flat hierarchy, one
narrow column on a laptop, a heavy strip of days, and badges everywhere.

**Decisions.**
- A news-briefing layout, not a magazine. Each day is one section: a day header
  (weekday, date, count, podcast), then three modules with their own identity:
  *Top stories* (one lead card, two featured cards), *More stories* (a list of
  rows on a phone, two columns of compact cards on wider screens) and
  *Headlines only*. Headings follow the structure: day h2, module h3, story h4.
- Lists over grids for text: stories have no images, and a list of headlines
  scans faster than a grid of tiles (the usual list-vs-grid guidance). So the
  laptop gets two wide columns, not three narrow ones that wrap headlines to
  three lines.
- One visual system in tokens: a cool neutral palette with one warm accent,
  four surfaces (bg, surface, raised, sunk), a single sans type scale, three
  radii, and a line glyph per topic. Light, dark and a warm Reading theme share
  it. Contrast is gated by `site-themes.test.ts` (4.5:1 for every text colour
  on every surface, the topic colours and the listen card). Reusable visual and
  motion principles, figure-by-figure specifications, and the animation-tooling
  evaluation live in [`design-and-motion-principles.md`](design-and-motion-principles.md).
- A story gives its facts: the per-story vocabulary glossary is gone from the
  page (it stays in the edition JSON). Explaining terms is the podcast's job.

## Daily feed

**Decisions.**
- The front page opens on the newest day. Below each day, *Load previous day*
  appends the day before (T, then T−1, then T−2), fetched as that day's own
  page: no new endpoint, no full history download, and a plain link without
  the script.
- One request at a time; a day is never added twice; busy, failed and end
  states are visible on the control and announced in one live region; after
  two failures the control is followed as a link (a lapsed sign-in renews).
- Back to a newer day: each day's bar sticks under the masthead while you are
  in that day, names the date once its heading has scrolled away, and offers
  "↑ Fri, Dec 18", which scrolls back in place (or opens that day's page).
- Missed weekdays between editions are one quiet line. The full list of
  editions moved to `/archive.html` (months, newest first).

**Weight.** First visit 108.4 KB / 30.1 KB gzipped (was 90 KB / 26.3 KB before the
redesign, 106.2 KB / 29.3 KB before the motion and layout polish pass); the growth
is the cached stylesheet and scripts. Each further day costs its page alone,
45.6 KB / 12.6 KB gzipped (was 49.5 KB / 14.0 KB). Ceilings in `site.test.ts` sit
just above these. Splitting the languages into separate pages remains the owner's
open decision.

**Checked.** `apps/worker/test/feed.test.ts` (loader states, double tap,
failure, wrong page, end, modified click) and Playwright runs through the
Worker on phone and laptop: first-screen lead, kept reading position,
appended day with focus and announcement, filters and podcast buttons on an
appended day, the day bar and its jump back, no JavaScript, 320 px, Chinese,
both languages, and light, dark and Reading themes.

## Podcast transcript

**Problem.** The bibles quoted a transition library and example lines that the
model copied, invited a theme every day, set a joke quota, and gave hosts
personas that drifted into invented jobs. Most rules lived only in prose:
a synthetic script breaking twelve of them passed every guard.

**Decisions.**
- Connections are planned and checked, never assumed: the producer may propose
  up to two (shared, contrast, continues), each with a short quote from every
  story it links; code keeps a connection only when each quote is in that
  story's material, and puts those stories next to each other. With none kept,
  the writer is told the stories are separate. A quote must say what happened,
  not just name a product both stories mention; a link may point back only to a
  connected story the listener has already heard; and plan prose cannot carry a
  link the check dropped (follow-up to the PR 69 review).
- One genuine clarifying question per deep story at most, answered in plain
  words from the material (including its vocabulary definitions): what is new,
  why it matters, what it changes. Interpretation is marked as such.
- Bibles describe instead of quoting; transitions are short and varied, no
  announcement before every item; the sign-off fits the day.
- Deterministic guards for what code can see (forced themes, announcements,
  repeated transitions, the other language, invented names and pasts, copied
  examples, laugh count, visual references, the day in the sign-off), every
  finding scoped to a turn so repair stays surgical.

## Console

**Decisions.** Say what the CLIs say (the retry time in the edition's time
zone, "no worker answered" rather than "Temporal is unreachable"), refresh the
page when the run's state changes or the date rolls over, keep one poll in
flight, fit a phone, and meet AA contrast. No new buttons.

## Rollout

Export re-renders only the exported day and its neighbours, so after this
merges, re-export every past published date once (`pnpm export:edition
<date>` per date). Until a day is re-exported, "Load previous day" opens it
as its own page instead of appending it to the feed (a day page without the
feed markup is opened, not treated as a failure). Empty published dates
refuse and are skipped by the feed and archive.

## Not in this round

Failure classes A/B/C, a repair mode for degraded editions, the stale daily
`podcast:backfill`, a console podcast button (after a week's baseline), a
dead-code audit, and a paid listening trial of the new transcript rules.

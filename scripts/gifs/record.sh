#!/bin/sh
# Records the demo GIFs from the real system (never mocked):
#   docs/crash-and-resume.gif  — a real `pnpm kill-test` run, recorded with VHS at 12x speed
#   docs/edition-history.gif   — the real edition's event history in the Temporal Web UI, via Playwright + ffmpeg
#   docs/approve-edition.gif   — a real edition approved in the console (Step 5), via Playwright + ffmpeg
#   docs/morning-schedule.gif  — the daily schedule plus a backfill producing a past date's edition (Step 6), via VHS
#
# Prerequisites: ffmpeg and VHS (+ ttyd) on PATH; a Temporal dev server on localhost:7233;
# pnpm on PATH; for the Playwright GIFs, Playwright + Chromium installed somewhere and
# PLAYWRIGHT_MODULE pointing at that directory, plus the run ID of a completed edition:
#   PLAYWRIGHT_MODULE=/path/to/playwright-install pnpm gifs -- <runId>
# For the approve GIF, the worker (with a local model) and the console on
# localhost:3000 must also be running and today's edition not yet started:
#   APPROVE_GIF=1 PLAYWRIGHT_MODULE=/path/to/playwright-install pnpm gifs
# For the morning-schedule GIF, the persistent dev server, the worker (with a
# local model) and the daily schedule must be running, and the backfilled
# date's edition must not exist yet (the tape waits for it to publish):
#   MORNING_GIF=1 pnpm gifs
# For the safe-deploy GIF (Step 8), the dev server must be running with the
# final proof edition (2026-11-20) and its story children completed, and
# CHILD_ID may name the completed child whose history is shown (default
# story-3):
#   SAFE_DEPLOY_GIF=1 pnpm gifs
# For the LaunchAgent install GIF (Step 6), run on macOS from the master
# checkout; it really (re)installs the agents, which is safe to repeat.
# Like every mode here it re-records crash-and-resume.gif first; to record
# only this GIF, run `vhs scripts/gifs/launchagents.tape` instead:
#   LAUNCHAGENTS_GIF=1 pnpm gifs
set -e
cd "$(dirname "$0")/../.."

vhs scripts/gifs/crash-and-resume.tape

if [ -n "$1" ] && [ -n "$PLAYWRIGHT_MODULE" ]; then
  FRAMES="$(mktemp -d)/frames"
  node scripts/gifs/edition-history.mjs "$1" "$FRAMES"
  cp "$FRAMES/f0.png" "$FRAMES/f3.png"
  ffmpeg -y -v error -framerate 0.7 -i "$FRAMES/f%d.png" \
    -vf "scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer" \
    -loop 0 docs/edition-history.gif
else
  echo "skipping edition-history.gif: pass a run ID and set PLAYWRIGHT_MODULE (see header)"
fi

if [ -n "$APPROVE_GIF" ] && [ -n "$PLAYWRIGHT_MODULE" ]; then
  FRAMES="$(mktemp -d)/frames"
  node scripts/gifs/approve-edition.mjs "$FRAMES"
  ffmpeg -y -v error -framerate 3 -i "$FRAMES/f%d.png" \
    -vf "scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer" \
    -loop 0 docs/approve-edition.gif
else
  echo "skipping approve-edition.gif: set APPROVE_GIF=1 and PLAYWRIGHT_MODULE (see header)"
fi

if [ -n "$MORNING_GIF" ]; then
  vhs scripts/gifs/morning-schedule.tape
else
  echo "skipping morning-schedule.gif: set MORNING_GIF=1 (see header)"
fi

if [ -n "$SAFE_DEPLOY_GIF" ]; then
  vhs scripts/gifs/safe-deploy.tape
else
  echo "skipping safe-deploy.gif: set SAFE_DEPLOY_GIF=1 (see header)"
fi

if [ -n "$LAUNCHAGENTS_GIF" ]; then
  vhs scripts/gifs/launchagents.tape
else
  echo "skipping launchagents-install.gif: set LAUNCHAGENTS_GIF=1 (see header)"
fi

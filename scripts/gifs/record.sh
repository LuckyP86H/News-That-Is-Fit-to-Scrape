#!/bin/sh
# Records the Step 4 demo GIFs from the real system (never mocked):
#   docs/crash-and-resume.gif  — a real `pnpm kill-test` run, recorded with VHS at 12x speed
#   docs/edition-history.gif   — the real edition's event history in the Temporal Web UI, via Playwright + ffmpeg
#
# Prerequisites: ffmpeg and VHS (+ ttyd) on PATH; a Temporal dev server on localhost:7233;
# pnpm on PATH; for the history GIF, Playwright + Chromium installed somewhere and
# PLAYWRIGHT_MODULE pointing at that directory, plus the run ID of a completed edition:
#   PLAYWRIGHT_MODULE=/path/to/playwright-install pnpm gifs -- <runId>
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

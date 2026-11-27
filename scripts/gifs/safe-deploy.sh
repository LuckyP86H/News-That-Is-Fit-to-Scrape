#!/bin/sh
# The Step 8 safe-deploy story, from the real local system (run by safe-deploy.tape):
# the final-code edition completed, one story child's own separate history, the
# v2 layout it rendered, and the replay suite passing over every fixture —
# including the history recorded before the patch existed.
# Expects: the dev server running, the final proof edition (2026-11-20) and its
# story children completed, and CHILD_ID + CHILD_RUN_ID naming one completed
# child OF THAT RUN (workflow IDs repeat across runs — the kill test starts
# story-<id> children too — so the run ID pins the final edition's child).
set -e
cd "$(dirname "$0")/../.."
CHILD_ID="${CHILD_ID:-story-3}"
CHILD_RUN_ID="${CHILD_RUN_ID:-01a211b7-353d-74b6-868d-fcf3167b7c04}"
TEMPORAL="$HOME/.temporalio/bin/temporal"
[ -x "$TEMPORAL" ] || TEMPORAL=temporal

echo '$ temporal workflow describe -w edition-2026-11-20   # the final-code edition'
"$TEMPORAL" workflow describe -w edition-2026-11-20 | grep -E 'WorkflowId|RunId|Status|Type'
sleep 3
echo
echo "\$ temporal workflow show -w $CHILD_ID -r $CHILD_RUN_ID   # that child of THIS edition: its OWN history, summarize + self-check only"
"$TEMPORAL" workflow show -w "$CHILD_ID" -r "$CHILD_RUN_ID"
sleep 3
echo
echo '$ head -7 .data/published/2026-11-20.md   # the render-v2 layout: a contents block'
head -7 .data/published/2026-11-20.md
sleep 3
echo
echo '$ pnpm vitest run apps/worker/test/replay.test.ts   # Step 4 + pre-patch + render-v2 + child + final histories all replay'
npx -y pnpm@12.18.0 exec vitest run apps/worker/test/replay.test.ts 2>&1 | grep -E '✓|Tests|Test Files'
sleep 3
echo
echo 'Safe deploy: old runs kept their commands, new runs took the new path — nothing in flight broke.'

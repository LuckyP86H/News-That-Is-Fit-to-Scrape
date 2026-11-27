#!/bin/sh
# Install (or reinstall) the newsroom LaunchAgents on macOS (plan Step 6).
#
#   sh ops/launchd/install.sh              # install, start, create the schedule, check
#   sh ops/launchd/install.sh --check      # only report the current state
#   sh ops/launchd/install.sh --uninstall  # stop the agents and remove them
#
# Safe to re-run: each agent is stopped, re-rendered from its template in
# this folder and started again, and the schedule upsert is idempotent.
# The agents run the code in this checkout, so keep it on `master`: a branch
# switch changes what the worker runs the next time it restarts.
#
# Overrides (optional): NEWSROOM_REPO (the checkout the agents run; default:
# the one this script lives in), TEMPORAL (default: `command -v temporal`),
# NODE24 (default: the newest ~/.nvm/versions/node/v24.*/bin/node).
set -eu

HERE=$(cd "$(dirname "$0")" && pwd -P)
REPO=${NEWSROOM_REPO:-$(cd "$HERE/../.." && pwd -P)}
AGENTS="$HOME/Library/LaunchAgents"
DOMAIN="gui/$(id -u)"
LABELS="com.newsroom.temporal-server com.newsroom.worker com.newsroom.ollama-nocloud"

say() { printf '\n== %s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

stop_agent() {
  launchctl bootout "$DOMAIN/$1" 2>/dev/null || true
  # bootout returns before the job is gone; bootstrap fails if it is still there.
  i=0
  while launchctl print "$DOMAIN/$1" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -le 50 ] || fail "$1 did not stop"; sleep 0.2
  done
}

check() {
  say "Agents (launchctl)"
  for label in $LABELS; do
    if launchctl print "$DOMAIN/$label" >/dev/null 2>&1; then
      state=$(launchctl print "$DOMAIN/$label" | awk -F' = ' '/^\tstate = /{print $2; exit}')
      pid=$(launchctl print "$DOMAIN/$label" | awk -F' = ' '/^\tpid = /{print $2; exit}')
      [ "$label" = com.newsroom.ollama-nocloud ] && state="loaded (runs once at login)"
      printf '  %-30s %s%s\n' "$label" "$state" "${pid:+ (pid $pid)}"
    else
      printf '  %-30s not installed\n' "$label"
    fi
  done
  printf '  OLLAMA_NO_CLOUD=%s\n' "$(launchctl getenv OLLAMA_NO_CLOUD || true)"
  say "Temporal server (localhost:7233, Web UI http://localhost:8233)"
  echo "  $("$TEMPORAL" operator cluster health 2>&1 | head -n 1)"
  say "Worker pollers (logs: .data/logs/worker.error.log, where the SDK writes)"
  pid=$(launchctl print "$DOMAIN/com.newsroom.worker" 2>/dev/null | awk -F' = ' '/^\tpid = /{print $2; exit}')
  for queue in newsroom llm; do
    if [ -n "$pid" ] && "$TEMPORAL" task-queue describe --task-queue "$queue" 2>/dev/null | grep -q " $pid@"; then
      printf '  %-9s polled by the worker (pid %s)\n' "$queue" "$pid"
    else
      printf '  %-9s NOT polled by the running worker\n' "$queue"
    fi
  done
  say "Daily schedule"
  if json=$("$TEMPORAL" schedule describe --schedule-id daily-edition -o json 2>/dev/null); then
    printf '%s' "$json" | "$NODE24" -e '
      let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
        const j = JSON.parse(s);
        const next = j.info?.futureActionTimes?.[0] ?? "none";
        console.log(`  daily-edition: paused=${j.schedule?.state?.paused ?? false}, next run ${next}`);
      });'
  else
    echo "  daily-edition: not found"
  fi
}

TEMPORAL=${TEMPORAL:-$(command -v temporal || true)}
[ -x "$TEMPORAL" ] || fail "Temporal CLI not found (brew install temporal, or set TEMPORAL=)"
if [ -z "${NODE24:-}" ]; then
  NODE24=$(ls -d "$HOME"/.nvm/versions/node/v24.*/bin/node 2>/dev/null | sort -V | tail -n 1 || true)
fi
[ -x "${NODE24:-}" ] || fail "Node 24 not found (nvm install 24, or set NODE24=)"
case "$("$NODE24" -v)" in v24.*) ;; *) fail "$NODE24 is not Node 24" ;; esac
[ -f "$REPO/apps/worker/src/main.ts" ] || fail "$REPO is not this repo"

case "${1:-}" in
  --check) check; exit 0 ;;
  --uninstall)
    say "Stopping and removing the agents"
    for label in $LABELS; do stop_agent "$label"; rm -f "$AGENTS/$label.plist"; echo "  removed $label"; done
    exit 0 ;;
  "") ;;
  *) fail "unknown option $1 (use --check or --uninstall)" ;;
esac

tilde() { printf '%s' "$1" | sed "s|^$HOME|~|"; }
say "Paths"
echo "  repo:     $(tilde "$REPO") ($(git -C "$REPO" branch --show-current 2>/dev/null || echo '?'))"
echo "  temporal: $(tilde "$TEMPORAL")"
echo "  node:     $(tilde "$NODE24")"
mkdir -p "$REPO/.data/logs" "$AGENTS"

say "Rendering and starting the agents"
for label in $LABELS; do
  stop_agent "$label"
  sed -e "s|__REPO__|$REPO|g" -e "s|__TEMPORAL__|$TEMPORAL|g" -e "s|__NODE24__|$NODE24|g" \
    "$HERE/$label.plist" > "$AGENTS/$label.plist"
  ! grep -q '__[A-Z0-9]*__' "$AGENTS/$label.plist" || fail "$label.plist still has a placeholder"
  plutil -lint -s "$AGENTS/$label.plist"
  launchctl bootstrap "$DOMAIN" "$AGENTS/$label.plist"
  echo "  started $label"
  if [ "$label" = com.newsroom.temporal-server ]; then
    i=0
    until "$TEMPORAL" operator cluster health >/dev/null 2>&1; do
      i=$((i + 1)); [ "$i" -le 60 ] || fail "the Temporal server did not become healthy (see .data/logs/)"; sleep 0.5
    done
    echo "  temporal server is healthy"
  fi
  if [ "$label" = com.newsroom.worker ]; then
    i=0
    pid=$(launchctl print "$DOMAIN/$label" | awk -F' = ' '/^\tpid = /{print $2; exit}')
    until "$TEMPORAL" task-queue describe --task-queue llm 2>/dev/null | grep -q " $pid@"; do
      i=$((i + 1)); [ "$i" -le 120 ] || fail "the worker is not polling (see .data/logs/worker.error.log)"; sleep 0.5
    done
    echo "  worker is polling"
  fi
done

say "Creating or updating the daily schedule"
(cd "$REPO/apps/worker" && TEMPORAL_PROFILE=local "$NODE24" src/upsert-schedule.ts) | sed -e 's/ Next runs:.*//' -e 's/^/  /'

check
# Ollama reads OLLAMA_NO_CLOUD when it starts; an instance started before the
# setting existed needs one restart.
pid=$(pgrep -x ollama | head -n 1 || true)
if [ -n "$pid" ] && ! ps eww -o command= -p "$pid" | tr ' ' '\n' | grep -qx 'OLLAMA_NO_CLOUD=1'; then
  echo
  echo "Ollama is running without OLLAMA_NO_CLOUD: quit it from the menu bar and reopen it once."
fi

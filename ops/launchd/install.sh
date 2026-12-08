#!/bin/sh
# Install (or reinstall) the newsroom LaunchAgents on macOS (plan Step 6).
#
#   sh ops/launchd/install.sh              # install, start, create the schedule, check
#   sh ops/launchd/install.sh --check      # only report the current state
#   sh ops/launchd/install.sh --uninstall  # stop the agents and remove them
#
# Safe to re-run: every plist is rendered and validated before any running
# agent is touched; then each agent is stopped, replaced and started again,
# and the schedule upsert is idempotent.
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
SERVER=com.newsroom.temporal-server
WORKER=com.newsroom.worker
NOCLOUD=com.newsroom.ollama-nocloud
MORNING=com.newsroom.morning-check
LABELS="$SERVER $WORKER $NOCLOUD $MORNING"

say() { printf '\n== %s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }
tilde() { printf '%s' "$1" | sed "s|^$HOME|~|"; }
# The dev server (SQLite) sometimes answers slower than the CLI's 5 s default.
tctl() { "$TEMPORAL" "$@" --command-timeout 30s; }
agent_pid() { launchctl print "$DOMAIN/$1" 2>/dev/null | awk -F' = ' '/^\tpid = /{print $2; exit}'; }

stop_agent() {
  launchctl bootout "$DOMAIN/$1" 2>/dev/null || true
  # bootout returns before the job is gone; bootstrap fails if it is still there.
  i=0
  while launchctl print "$DOMAIN/$1" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -le 50 ] || fail "$1 did not stop"; sleep 0.2
  done
}

# --uninstall needs only launchctl: it runs before any tool discovery, so it
# works even when the Temporal CLI or Node 24 is gone.
MODE=${1:-install}
case "$MODE" in
  install | --check) ;;
  --uninstall)
    say "Stopping and removing the agents"
    for label in $LABELS; do stop_agent "$label"; rm -f "$AGENTS/$label.plist"; echo "  removed $label"; done
    exit 0 ;;
  *) fail "unknown option $MODE (use --check or --uninstall)" ;;
esac

# Tool discovery collects problems instead of exiting, so --check can still
# report the agents' state when a tool is missing.
PROBLEMS=""
TEMPORAL=${TEMPORAL:-$(command -v temporal || true)}
[ -x "$TEMPORAL" ] || PROBLEMS="$PROBLEMS
  Temporal CLI not found (brew install temporal, or set TEMPORAL=)"
if [ -z "${NODE24:-}" ]; then
  NODE24=$(ls -d "$HOME"/.nvm/versions/node/v24.*/bin/node 2>/dev/null | sort -V | tail -n 1 || true)
fi
if [ ! -x "${NODE24:-}" ]; then
  PROBLEMS="$PROBLEMS
  Node 24 not found (nvm install 24, or set NODE24=)"
else
  case "$("$NODE24" -v)" in v24.*) ;; *) PROBLEMS="$PROBLEMS
  $(tilde "$NODE24") is not Node 24" ;; esac
fi
[ -f "$REPO/apps/worker/src/main.ts" ] || PROBLEMS="$PROBLEMS
  $(tilde "$REPO") is not this repo"

check() {
  say "Agents (launchctl)"
  for label in $LABELS; do
    if launchctl print "$DOMAIN/$label" >/dev/null 2>&1; then
      state=$(launchctl print "$DOMAIN/$label" | awk -F' = ' '/^\tstate = /{print $2; exit}')
      pid=$(agent_pid "$label")
      [ "$label" = "$NOCLOUD" ] && state="loaded (runs once at login)"
      [ "$label" = "$MORNING" ] && state="loaded (runs Mon-Fri at 08:00)"
      printf '  %-30s %s%s\n' "$label" "$state" "${pid:+ (pid $pid)}"
    else
      printf '  %-30s not installed\n' "$label"
    fi
  done
  printf '  OLLAMA_NO_CLOUD=%s\n' "$(launchctl getenv OLLAMA_NO_CLOUD || true)"
  last=$(tail -n 1 "$REPO/.data/logs/morning-check.log" 2>/dev/null || true)
  printf '  last morning check: %s\n' "${last:-none yet}"
  if [ -n "$PROBLEMS" ]; then
    say "Problems (the checks below need these tools)"
    printf '%s\n' "$PROBLEMS" | sed '/^$/d'
    return 0
  fi
  say "Temporal server (localhost:7233, Web UI http://localhost:8233)"
  echo "  $(tctl operator cluster health 2>&1 | head -n 1)"
  [ -n "$(agent_pid "$SERVER")" ] || echo "  WARNING: the launchd server job is not running; something else may own port 7233"
  say "Worker pollers (logs: .data/logs/worker.error.log, where the SDK writes)"
  pid=$(agent_pid "$WORKER")
  for queue in newsroom llm; do
    if [ -n "$pid" ] && tctl task-queue describe --task-queue "$queue" 2>/dev/null | grep -q " $pid@"; then
      printf '  %-9s polled by the worker (pid %s)\n' "$queue" "$pid"
    else
      printf '  %-9s NOT polled by the running worker\n' "$queue"
    fi
  done
  say "Schedules"
  for sched in daily-edition weekly-episode; do
    if json=$(tctl schedule describe --schedule-id "$sched" -o json 2>/dev/null); then
      printf '%s' "$json" | "$NODE24" -e '
        const id = process.argv[1];
        let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
          try {
            const j = JSON.parse(s);
            const next = j.info?.futureActionTimes?.[0] ?? "none";
            console.log(`  ${id}: paused=${j.schedule?.state?.paused ?? false}, next run ${next}`);
          } catch {
            console.log(`  ${id}: could not parse schedule description`);
          }
        });' "$sched"
    else
      echo "  $sched: not found"
    fi
  done
}

if [ "$MODE" = --check ]; then check; exit 0; fi
[ -z "$PROBLEMS" ] || fail "cannot install:$PROBLEMS"

say "Paths"
BRANCH=$(git -C "$REPO" branch --show-current 2>/dev/null || echo '?')
echo "  repo:     $(tilde "$REPO") ($BRANCH)"
echo "  temporal: $(tilde "$TEMPORAL")"
echo "  node:     $(tilde "$NODE24")"
[ "$BRANCH" = master ] || echo "  WARNING: the checkout is on '$BRANCH', not master; the worker will run this branch's code"

# 1. Render and validate all three plists before touching a running agent,
#    so a failed reinstall leaves the working pipeline as it was.
say "Rendering and validating the agents"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
for label in $LABELS; do
  sed -e "s|__REPO__|$REPO|g" -e "s|__TEMPORAL__|$TEMPORAL|g" -e "s|__NODE24__|$NODE24|g" \
    "$HERE/$label.plist" > "$STAGE/$label.plist"
  ! grep -q '__[A-Z0-9]*__' "$STAGE/$label.plist" || fail "$label.plist still has a placeholder; nothing was changed"
  plutil -lint -s "$STAGE/$label.plist" || fail "$label.plist is not a valid plist; nothing was changed"
  echo "  ok $label"
done

# 2. Port 7233 must belong to the launchd server. A server started by hand
#    would answer the health check while the launchd job crash-loops.
if tctl operator cluster health >/dev/null 2>&1 && [ -z "$(agent_pid "$SERVER")" ]; then
  fail "a Temporal server that launchd does not own is answering on 7233 (a terminal 'temporal server start-dev'?). Stop it, then re-run; nothing was changed"
fi

# 3. Replace and start the agents: the worker stops before the server it uses.
say "Starting the agents"
mkdir -p "$REPO/.data/logs" "$AGENTS"
stop_agent "$WORKER"
stop_agent "$SERVER"
if tctl operator cluster health >/dev/null 2>&1; then
  fail "something other than launchd still answers on 7233 after the server agent stopped. Stop it, then re-run (the agents are stopped)"
fi
for label in $SERVER $WORKER $NOCLOUD $MORNING; do
  stop_agent "$label"
  mv "$STAGE/$label.plist" "$AGENTS/$label.plist"
  launchctl bootstrap "$DOMAIN" "$AGENTS/$label.plist"
  echo "  started $label"
  case "$label" in
    "$SERVER")
      i=0
      until [ -n "$(agent_pid "$SERVER")" ] && tctl operator cluster health >/dev/null 2>&1; do
        i=$((i + 1)); [ "$i" -le 60 ] || fail "the launchd server did not become healthy (see .data/logs/temporal-server*.log)"; sleep 0.5
      done
      echo "  temporal server is healthy (pid $(agent_pid "$SERVER"))" ;;
    "$WORKER")
      # Re-read the PID each time: the job may not have spawned yet, and
      # KeepAlive may have restarted it under a new PID.
      i=0
      while :; do
        pid=$(agent_pid "$WORKER")
        if [ -n "$pid" ] && tctl task-queue describe --task-queue llm 2>/dev/null | grep -q " $pid@"; then break; fi
        i=$((i + 1)); [ "$i" -le 120 ] || fail "the worker is not polling (see .data/logs/worker.error.log)"; sleep 0.5
      done
      echo "  worker is polling (pid $pid)" ;;
  esac
done

# 4. The schedule. Capture first: in a pipeline, sh would report sed's status
#    and hide a failed upsert.
say "Creating or updating the schedules"
if ! out=$(cd "$REPO/apps/worker" && TEMPORAL_PROFILE=local "$NODE24" src/upsert-schedule.ts); then
  [ -z "$out" ] || printf '%s\n' "$out" | sed 's/^/  /'
  fail "the schedule upsert failed (output above)"
fi
printf '%s\n' "$out" | sed -e 's/ Next runs:.*//' -e 's/^/  /'

check
# Ollama reads OLLAMA_NO_CLOUD when it starts; an instance started before the
# setting existed needs one restart.
pid=$(pgrep -x ollama | head -n 1 || true)
if [ -n "$pid" ] && ! ps eww -o command= -p "$pid" | tr ' ' '\n' | grep -qx 'OLLAMA_NO_CLOUD=1'; then
  echo
  echo "Ollama is running without OLLAMA_NO_CLOUD: quit it from the menu bar and reopen it once."
fi

#!/bin/sh
# Demo recorded into docs/morning-schedule.gif by the VHS tape next to this
# script — always against the real running system, never mocked:
# the persistent dev server, the worker and the local model must be running,
# and the daily schedule must exist (`pnpm schedule:upsert`).
#
# What it shows: the daily-edition schedule (06:30 America/Toronto, overlap
# SKIP, 12-hour catch-up), a backfill over one past 06:30 slot (2026-11-19),
# and the published edition carrying that past date — produced today, dated
# by the schedule's scheduled start time, not by "now".
set -e
cd "$(dirname "$0")/../.."
export PATH="$HOME/.temporalio/bin:/opt/homebrew/bin:$PATH"

echo "$ temporal schedule describe --schedule-id daily-edition"
temporal schedule describe --schedule-id daily-edition | grep -E "ScheduleId|Spec|TimeZoneName|OverlapPolicy|CatchupWindow|NextRunTime|Paused"

echo
echo "$ temporal schedule backfill --schedule-id daily-edition --start-time 2026-11-19T11:30:00Z --end-time 2026-11-19T12:30:00Z"
temporal schedule backfill --schedule-id daily-edition --start-time 2026-11-19T11:30:00Z --end-time 2026-11-19T12:30:00Z

echo
echo "Waiting for the 2026-11-19 edition to publish (summaries run one at a time)..."
while [ ! -f .data/published/2026-11-19.md ]; do sleep 10; done

echo
echo "$ ls .data/published/"
ls .data/published/
echo
echo "$ head -8 .data/published/2026-11-19.md"
head -8 .data/published/2026-11-19.md

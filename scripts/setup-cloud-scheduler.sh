#!/usr/bin/env bash
# ABOUTME: Enables Cloud Scheduler and creates or updates the job that dispatches daily-sync on time.
# ABOUTME: Teardown: scripts/teardown-cloud-scheduler.sh. The GitHub token never touches this machine's disk.
set -euo pipefail

PROJECT=demoo-ooclock
TOKEN_SECRET=github-token-content-manager-dispatch

cd "$(dirname "$0")/.."

echo "[setup-cloud-scheduler] Enabling cloudscheduler.googleapis.com in ${PROJECT}..."
gcloud services enable cloudscheduler.googleapis.com --project="${PROJECT}"

echo "[setup-cloud-scheduler] Checking that the ${TOKEN_SECRET} secret exists..."
if ! gcloud secrets describe "${TOKEN_SECRET}" --project="${PROJECT}" --format="value(name)" > /dev/null; then
  echo "[setup-cloud-scheduler] Secret ${TOKEN_SECRET} not found in ${PROJECT}. Create it first (see .claude/CLAUDE.md, Cloud Scheduler trigger)." >&2
  exit 1
fi

# The job is built in Node and sent to the Cloud Scheduler REST API. Passing the token to
# gcloud as a command-line flag would write it to gcloud's local log files.
node src/cloud-scheduler-job.js

echo "[setup-cloud-scheduler] Done. Remove the job with: scripts/teardown-cloud-scheduler.sh"

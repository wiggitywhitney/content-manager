#!/usr/bin/env bash
# ABOUTME: Deletes the Cloud Scheduler job that dispatches daily-sync (created by setup-cloud-scheduler.sh).
# ABOUTME: Deletes rather than pauses, because Cloud Scheduler bills paused jobs.
set -euo pipefail

echo "[teardown-cloud-scheduler] Deleting content-manager-daily-sync..."
gcloud scheduler jobs delete content-manager-daily-sync --location=us-central1 --project=demoo-ooclock --quiet
echo "[teardown-cloud-scheduler] Deleted. GitHub's own crons in daily-sync.yml keep running."

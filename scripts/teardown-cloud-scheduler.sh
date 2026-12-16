#!/usr/bin/env bash
# ABOUTME: Removes the Cloud Scheduler job, Cloud Workflows workflow, IAM bindings, and service
# ABOUTME: account created by setup-cloud-scheduler.sh. Deletes the job, since paused jobs are billed.
set -euo pipefail

PROJECT=demoo-ooclock
LOCATION=us-central1
SA="content-manager-dispatch@${PROJECT}.iam.gserviceaccount.com"
WORKFLOW=content-manager-dispatch
JOB=content-manager-daily-sync
TOKEN_SECRET=github-token-content-manager-dispatch

echo "[teardown-cloud-scheduler] 1/4 Deleting scheduler job ${JOB}..."
if gcloud scheduler jobs describe "${JOB}" --location="${LOCATION}" --project="${PROJECT}" --format="value(name)" > /dev/null 2>&1; then
  gcloud scheduler jobs delete "${JOB}" --location="${LOCATION}" --project="${PROJECT}" --quiet
else
  echo "[teardown-cloud-scheduler] ${JOB} not found, skipping"
fi

echo "[teardown-cloud-scheduler] 2/4 Deleting workflow ${WORKFLOW}..."
if gcloud workflows describe "${WORKFLOW}" --location="${LOCATION}" --project="${PROJECT}" --format="value(name)" > /dev/null 2>&1; then
  gcloud workflows delete "${WORKFLOW}" --location="${LOCATION}" --project="${PROJECT}" --quiet
else
  echo "[teardown-cloud-scheduler] ${WORKFLOW} not found, skipping"
fi

echo "[teardown-cloud-scheduler] 3/4 Removing IAM bindings and service account ${SA}..."
if gcloud iam service-accounts describe "${SA}" --project="${PROJECT}" --format="value(email)" > /dev/null 2>&1; then
  gcloud secrets remove-iam-policy-binding "${TOKEN_SECRET}" --project="${PROJECT}" --member="serviceAccount:${SA}" --role=roles/secretmanager.secretAccessor --condition=None > /dev/null
  gcloud projects remove-iam-policy-binding "${PROJECT}" --member="serviceAccount:${SA}" --role=roles/workflows.invoker --condition=None > /dev/null
  echo "[teardown-cloud-scheduler] 4/4 Deleting service account..."
  gcloud iam service-accounts delete "${SA}" --project="${PROJECT}" --quiet
else
  echo "[teardown-cloud-scheduler] ${SA} not found, skipping"
fi

echo "[teardown-cloud-scheduler] Done. GitHub's own crons in daily-sync.yml keep running. The ${TOKEN_SECRET} secret is left in place."

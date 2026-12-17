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

# Runs a gcloud describe. Returns 0 if the resource exists and 1 if gcloud reports it doesn't.
# Any other failure (permissions, network, API) stops the script, so teardown never reports
# success after skipping a resource it couldn't check.
exists() {
  local err
  if err=$(gcloud "$@" 2>&1 > /dev/null); then
    return 0
  fi
  if [[ "$err" == *NOT_FOUND* ]]; then
    return 1
  fi
  echo "[teardown-cloud-scheduler] Lookup failed: ${err}" >&2
  exit 1
}

# Removes an IAM binding, treating an already-absent binding as done and stopping on any other error.
remove_binding() {
  local err
  if err=$(gcloud "$@" 2>&1 > /dev/null); then
    return 0
  fi
  if [[ "$err" == *"Policy binding with the specified principal, role, and condition not found"* ]]; then
    echo "[teardown-cloud-scheduler] Binding already absent: ${*: -2:1}"
    return 0
  fi
  echo "[teardown-cloud-scheduler] Removing binding failed: ${err}" >&2
  exit 1
}

echo "[teardown-cloud-scheduler] 1/4 Deleting scheduler job ${JOB}..."
if exists scheduler jobs describe "${JOB}" --location="${LOCATION}" --project="${PROJECT}" --format="value(name)"; then
  gcloud scheduler jobs delete "${JOB}" --location="${LOCATION}" --project="${PROJECT}" --quiet
else
  echo "[teardown-cloud-scheduler] ${JOB} not found, skipping"
fi

echo "[teardown-cloud-scheduler] 2/4 Deleting workflow ${WORKFLOW}..."
if exists workflows describe "${WORKFLOW}" --location="${LOCATION}" --project="${PROJECT}" --format="value(name)"; then
  gcloud workflows delete "${WORKFLOW}" --location="${LOCATION}" --project="${PROJECT}" --quiet
else
  echo "[teardown-cloud-scheduler] ${WORKFLOW} not found, skipping"
fi

echo "[teardown-cloud-scheduler] 3/4 Removing IAM bindings for ${SA}..."
if exists iam service-accounts describe "${SA}" --project="${PROJECT}" --format="value(email)"; then
  remove_binding secrets remove-iam-policy-binding "${TOKEN_SECRET}" --project="${PROJECT}" --member="serviceAccount:${SA}" --role=roles/secretmanager.secretAccessor --condition=None
  remove_binding projects remove-iam-policy-binding "${PROJECT}" --member="serviceAccount:${SA}" --role=roles/workflows.invoker --condition=None
  echo "[teardown-cloud-scheduler] 4/4 Deleting service account..."
  gcloud iam service-accounts delete "${SA}" --project="${PROJECT}" --quiet
else
  echo "[teardown-cloud-scheduler] ${SA} not found, skipping"
fi

echo "[teardown-cloud-scheduler] Done. GitHub's own crons in daily-sync.yml keep running. The ${TOKEN_SECRET} secret is left in place."

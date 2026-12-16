#!/usr/bin/env bash
# ABOUTME: Sets up Cloud Scheduler and Cloud Workflows to start daily-sync on time at each slot.
# ABOUTME: Teardown: scripts/teardown-cloud-scheduler.sh. No secret value passes through this script.
set -euo pipefail

PROJECT=demoo-ooclock
LOCATION=us-central1
SA_NAME=content-manager-dispatch
SA="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
WORKFLOW=content-manager-dispatch
JOB=content-manager-daily-sync
TOKEN_SECRET=github-token-content-manager-dispatch
SCHEDULE="17 13,17,21 * * *"
EXECUTIONS_URI="https://workflowexecutions.googleapis.com/v1/projects/${PROJECT}/locations/${LOCATION}/workflows/${WORKFLOW}/executions"
# Each execution also turns call logging off, since call logging prints connector secrets.
EXECUTION_BODY='{"callLogLevel":"LOG_NONE"}'

cd "$(dirname "$0")/.."

echo "[setup-cloud-scheduler] 1/6 Enabling the Workflows and Cloud Scheduler APIs..."
gcloud services enable workflows.googleapis.com cloudscheduler.googleapis.com --project="${PROJECT}"

echo "[setup-cloud-scheduler] 2/6 Checking that the ${TOKEN_SECRET} secret exists..."
if ! gcloud secrets describe "${TOKEN_SECRET}" --project="${PROJECT}" --format="value(name)" > /dev/null; then
  echo "[setup-cloud-scheduler] Secret ${TOKEN_SECRET} not found in ${PROJECT}. Create it first (see .claude/CLAUDE.md, Cloud Scheduler trigger)." >&2
  exit 1
fi

echo "[setup-cloud-scheduler] 3/6 Ensuring service account ${SA}..."
if ! gcloud iam service-accounts describe "${SA}" --project="${PROJECT}" --format="value(email)" > /dev/null 2>&1; then
  gcloud iam service-accounts create "${SA_NAME}" --project="${PROJECT}" --display-name="content-manager daily-sync dispatcher"
fi

echo "[setup-cloud-scheduler] 4/6 Granting access to the one secret and to starting workflows..."
gcloud secrets add-iam-policy-binding "${TOKEN_SECRET}" --project="${PROJECT}" --member="serviceAccount:${SA}" --role=roles/secretmanager.secretAccessor --condition=None > /dev/null
gcloud projects add-iam-policy-binding "${PROJECT}" --member="serviceAccount:${SA}" --role=roles/workflows.invoker --condition=None > /dev/null

echo "[setup-cloud-scheduler] 5/6 Deploying workflow ${WORKFLOW}..."
gcloud workflows deploy "${WORKFLOW}" --source=cloud/dispatch-daily-sync.workflow.yaml --location="${LOCATION}" --project="${PROJECT}" --service-account="${SA}" --call-log-level=log-none --execution-history-level=execution-history-basic

echo "[setup-cloud-scheduler] 6/6 Creating or updating scheduler job ${JOB}..."
# Retries stay within minutes so the GitHub run is still created in its slot's UTC hour.
if gcloud scheduler jobs describe "${JOB}" --location="${LOCATION}" --project="${PROJECT}" --format="value(name)" > /dev/null 2>&1; then
  gcloud scheduler jobs update http "${JOB}" --location="${LOCATION}" --project="${PROJECT}" --schedule="${SCHEDULE}" --time-zone=Etc/UTC --uri="${EXECUTIONS_URI}" --http-method=POST --update-headers=Content-Type=application/json --message-body="${EXECUTION_BODY}" --oauth-service-account-email="${SA}" --attempt-deadline=60s --max-retry-attempts=3 --min-backoff=30s --max-backoff=300s
else
  gcloud scheduler jobs create http "${JOB}" --location="${LOCATION}" --project="${PROJECT}" --schedule="${SCHEDULE}" --time-zone=Etc/UTC --uri="${EXECUTIONS_URI}" --http-method=POST --headers=Content-Type=application/json --message-body="${EXECUTION_BODY}" --oauth-service-account-email="${SA}" --attempt-deadline=60s --max-retry-attempts=3 --min-backoff=30s --max-backoff=300s
fi

echo "[setup-cloud-scheduler] Done. Remove everything with: scripts/teardown-cloud-scheduler.sh"

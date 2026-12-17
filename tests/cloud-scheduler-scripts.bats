#!/usr/bin/env bats
# ABOUTME: Tests scripts/setup-cloud-scheduler.sh and scripts/teardown-cloud-scheduler.sh
# ABOUTME: with gcloud replaced by a recorder, since the real one changes cloud resources.

bats_require_minimum_version 1.5.0

SA="content-manager-dispatch@demoo-ooclock.iam.gserviceaccount.com"

setup() {
  SETUP="$BATS_TEST_DIRNAME/../scripts/setup-cloud-scheduler.sh"
  TEARDOWN="$BATS_TEST_DIRNAME/../scripts/teardown-cloud-scheduler.sh"
  BIN="$BATS_TEST_TMPDIR/bin"
  CALLS="$BATS_TEST_TMPDIR/calls.log"
  mkdir -p "$BIN"
  : > "$CALLS"
  # Recorder: logs each call. GCLOUD_FAIL makes calls matching it fail; GCLOUD_MISSING makes
  # `describe` calls matching it fail, as gcloud does for a resource that doesn't exist.
  cat > "$BIN/gcloud" <<EOF
#!/usr/bin/env bash
echo "gcloud \$*" >> "$CALLS"
if [ -n "\${GCLOUD_FAIL:-}" ] && [[ "\$*" == *"\$GCLOUD_FAIL"* ]]; then echo "simulated failure" >&2; exit 1; fi
if [ -n "\${GCLOUD_MISSING:-}" ] && [[ "\$*" == *describe* ]] && [[ "\$*" == *"\$GCLOUD_MISSING"* ]]; then echo "ERROR: (gcloud) NOT_FOUND: Resource not found" >&2; exit 1; fi
if [ -n "\${GCLOUD_BINDING_ABSENT:-}" ] && [[ "\$*" == *remove-iam-policy-binding* ]] && [[ "\$*" == *"\$GCLOUD_BINDING_ABSENT"* ]]; then echo "ERROR: Policy binding with the specified principal, role, and condition not found!" >&2; exit 1; fi
exit 0
EOF
  chmod +x "$BIN/gcloud"
  export PATH="$BIN:$PATH"
}

@test "setup enables the Workflows and Cloud Scheduler APIs" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  grep -qx "gcloud services enable workflows.googleapis.com cloudscheduler.googleapis.com --project=demoo-ooclock" "$CALLS"
}

@test "setup checks that the token secret exists without ever reading its value" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  grep -qx "gcloud secrets describe github-token-content-manager-dispatch --project=demoo-ooclock --format=value(name)" "$CALLS"
  ! grep -q "versions access" "$CALLS"
}

@test "setup stops before creating anything when the token secret is missing" {
  GCLOUD_MISSING="secrets describe" run --separate-stderr "$SETUP"
  [ "$status" -ne 0 ]
  [[ "$stderr" == *"github-token-content-manager-dispatch"* ]]
  ! grep -q "service-accounts create" "$CALLS"
  ! grep -q "workflows deploy" "$CALLS"
}

@test "setup creates the service account when it doesn't exist" {
  GCLOUD_MISSING="service-accounts describe" run "$SETUP"
  [ "$status" -eq 0 ]
  grep -q "gcloud iam service-accounts create content-manager-dispatch --project=demoo-ooclock" "$CALLS"
}

@test "setup reuses an existing service account" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  ! grep -q "service-accounts create" "$CALLS"
}

@test "setup grants the service account access to only the one secret" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  grep -qx "gcloud secrets add-iam-policy-binding github-token-content-manager-dispatch --project=demoo-ooclock --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor --condition=None" "$CALLS"
  ! grep -q "projects add-iam-policy-binding.*secretAccessor" "$CALLS"
}

@test "setup lets the service account start workflow executions" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  grep -qx "gcloud projects add-iam-policy-binding demoo-ooclock --member=serviceAccount:$SA --role=roles/workflows.invoker --condition=None" "$CALLS"
}

@test "setup deploys the workflow with call logging off and basic history" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  line=$(grep "workflows deploy" "$CALLS")
  [[ "$line" == *"content-manager-dispatch"* ]]
  [[ "$line" == *"--source=cloud/dispatch-daily-sync.workflow.yaml"* ]]
  [[ "$line" == *"--service-account=$SA"* ]]
  [[ "$line" == *"--call-log-level=log-none"* ]]
  [[ "$line" == *"--execution-history-level=execution-history-basic"* ]]
  [[ "$line" == *"--location=us-central1"* ]]
}

@test "setup creates the scheduler job with OAuth and no secret header" {
  GCLOUD_MISSING="scheduler jobs describe" run "$SETUP"
  [ "$status" -eq 0 ]
  line=$(grep "scheduler jobs create http" "$CALLS")
  [[ "$line" == *"content-manager-daily-sync"* ]]
  [[ "$line" == *"--schedule=17 13,17,21 * * *"* ]]
  [[ "$line" == *"--time-zone=Etc/UTC"* ]]
  [[ "$line" == *"--uri=https://workflowexecutions.googleapis.com/v1/projects/demoo-ooclock/locations/us-central1/workflows/content-manager-dispatch/executions"* ]]
  [[ "$line" == *"--oauth-service-account-email=$SA"* ]]
  [[ "$line" == *'--message-body={"callLogLevel":"LOG_NONE"}'* ]]
  [[ "$line" == *"--headers=Content-Type=application/json"* ]]
  [[ "$line" != *"Authorization"* ]]
}

@test "setup updates the scheduler job when it already exists" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  ! grep -q "scheduler jobs create" "$CALLS"
  line=$(grep "scheduler jobs update http" "$CALLS")
  [[ "$line" == *"--update-headers=Content-Type=application/json"* ]]
  [[ "$line" == *"--oauth-service-account-email=$SA"* ]]
}

@test "setup deploys the workflow before pointing the scheduler at it" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  deploy=$(grep -n "workflows deploy" "$CALLS" | cut -d: -f1)
  job=$(grep -n "scheduler jobs update" "$CALLS" | cut -d: -f1)
  [ "$deploy" -lt "$job" ]
}

@test "setup stops when a step fails" {
  GCLOUD_FAIL="workflows deploy" run "$SETUP"
  [ "$status" -ne 0 ]
  ! grep -q "scheduler jobs" "$CALLS"
}

@test "setup reads the same secret the workflow definition reads" {
  grep -q "secret_id: github-token-content-manager-dispatch" "$BATS_TEST_DIRNAME/../cloud/dispatch-daily-sync.workflow.yaml"
}

@test "teardown deletes the job, workflow, IAM bindings, and service account" {
  run "$TEARDOWN"
  [ "$status" -eq 0 ]
  grep -qx "gcloud scheduler jobs delete content-manager-daily-sync --location=us-central1 --project=demoo-ooclock --quiet" "$CALLS"
  grep -qx "gcloud workflows delete content-manager-dispatch --location=us-central1 --project=demoo-ooclock --quiet" "$CALLS"
  grep -qx "gcloud secrets remove-iam-policy-binding github-token-content-manager-dispatch --project=demoo-ooclock --member=serviceAccount:$SA --role=roles/secretmanager.secretAccessor --condition=None" "$CALLS"
  grep -qx "gcloud projects remove-iam-policy-binding demoo-ooclock --member=serviceAccount:$SA --role=roles/workflows.invoker --condition=None" "$CALLS"
  grep -qx "gcloud iam service-accounts delete $SA --project=demoo-ooclock --quiet" "$CALLS"
  ! grep -q "pause" "$CALLS"
}

@test "teardown says so and continues when a piece is already gone" {
  GCLOUD_MISSING="scheduler jobs describe" run "$TEARDOWN"
  [ "$status" -eq 0 ]
  [[ "$output" == *"content-manager-daily-sync not found"* ]]
  ! grep -q "scheduler jobs delete" "$CALLS"
  grep -q "workflows delete" "$CALLS"
}

@test "teardown fails when a delete fails" {
  GCLOUD_FAIL="workflows delete" run "$TEARDOWN"
  [ "$status" -ne 0 ]
}

@test "teardown fails instead of skipping when a lookup fails for a reason other than not found" {
  GCLOUD_FAIL="scheduler jobs describe" run --separate-stderr "$TEARDOWN"
  [ "$status" -ne 0 ]
  [[ "$stderr" == *"simulated failure"* ]]
  [[ "$output" != *"Done"* ]]
  ! grep -q "workflows delete" "$CALLS"
}

@test "teardown fails when the service account lookup fails for another reason" {
  GCLOUD_FAIL="service-accounts describe" run "$TEARDOWN"
  [ "$status" -ne 0 ]
  ! grep -q "service-accounts delete" "$CALLS"
}

@test "teardown continues when an IAM binding is already absent" {
  GCLOUD_BINDING_ABSENT="secretmanager.secretAccessor" run "$TEARDOWN"
  [ "$status" -eq 0 ]
  [[ "$output" == *"already absent"* ]]
  grep -q "projects remove-iam-policy-binding" "$CALLS"
  grep -q "service-accounts delete" "$CALLS"
}

@test "teardown fails when removing an IAM binding fails for another reason" {
  GCLOUD_FAIL="projects remove-iam-policy-binding" run "$TEARDOWN"
  [ "$status" -ne 0 ]
  ! grep -q "service-accounts delete" "$CALLS"
}

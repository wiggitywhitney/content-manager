#!/usr/bin/env bats
# ABOUTME: Tests scripts/setup-cloud-scheduler.sh and scripts/teardown-cloud-scheduler.sh
# ABOUTME: with gcloud and node replaced by recorders, since the real ones change cloud resources.

bats_require_minimum_version 1.5.0

setup() {
  SETUP="$BATS_TEST_DIRNAME/../scripts/setup-cloud-scheduler.sh"
  TEARDOWN="$BATS_TEST_DIRNAME/../scripts/teardown-cloud-scheduler.sh"
  BIN="$BATS_TEST_TMPDIR/bin"
  CALLS="$BATS_TEST_TMPDIR/calls.log"
  mkdir -p "$BIN"
  : > "$CALLS"
  # Recorders: log each invocation; GCLOUD_FAIL makes gcloud fail when its args match.
  cat > "$BIN/gcloud" <<EOF
#!/usr/bin/env bash
echo "gcloud \$*" >> "$CALLS"
if [ -n "\${GCLOUD_FAIL:-}" ] && [[ "\$*" == *"\$GCLOUD_FAIL"* ]]; then echo "simulated failure" >&2; exit 1; fi
exit 0
EOF
  cat > "$BIN/node" <<EOF
#!/usr/bin/env bash
echo "node \$*" >> "$CALLS"
exit 0
EOF
  chmod +x "$BIN/gcloud" "$BIN/node"
  export PATH="$BIN:$PATH"
}

@test "setup enables the Cloud Scheduler API in demoo-ooclock" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  grep -qx "gcloud services enable cloudscheduler.googleapis.com --project=demoo-ooclock" "$CALLS"
}

@test "setup checks that the token secret exists without reading its value" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  grep -qx "gcloud secrets describe github-token-content-manager-dispatch --project=demoo-ooclock --format=value(name)" "$CALLS"
  ! grep -q "versions access" "$CALLS"
}

@test "setup applies the job through src/cloud-scheduler-job.js after enabling the API" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  [ "$(tail -1 "$CALLS")" = "node src/cloud-scheduler-job.js" ]
  enable_line=$(grep -n "services enable" "$CALLS" | cut -d: -f1)
  node_line=$(grep -n "^node " "$CALLS" | cut -d: -f1)
  [ "$enable_line" -lt "$node_line" ]
}

@test "setup stops before applying the job when the token secret is missing" {
  GCLOUD_FAIL="secrets describe" run --separate-stderr "$SETUP"
  [ "$status" -ne 0 ]
  ! grep -q "^node " "$CALLS"
  [[ "$stderr" == *"github-token-content-manager-dispatch"* ]]
}

@test "setup stops when enabling the API fails" {
  GCLOUD_FAIL="services enable" run "$SETUP"
  [ "$status" -ne 0 ]
  ! grep -q "^node " "$CALLS"
}

@test "setup never builds the job with gcloud flags, which gcloud would log locally" {
  run "$SETUP"
  [ "$status" -eq 0 ]
  ! grep -q "scheduler jobs create" "$CALLS"
  ! grep -q -- "--headers" "$SETUP"
}

@test "teardown deletes the job instead of pausing it, since paused jobs are billed" {
  run "$TEARDOWN"
  [ "$status" -eq 0 ]
  grep -qx "gcloud scheduler jobs delete content-manager-daily-sync --location=us-central1 --project=demoo-ooclock --quiet" "$CALLS"
  ! grep -q "pause" "$CALLS"
}

@test "teardown reports a failed delete" {
  GCLOUD_FAIL="jobs delete" run "$TEARDOWN"
  [ "$status" -ne 0 ]
}

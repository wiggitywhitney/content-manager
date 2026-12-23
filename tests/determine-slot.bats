#!/usr/bin/env bats
# ABOUTME: Tests scripts/determine-slot.sh, which classifies a daily-sync run
# ABOUTME: as morning, midday, evening, or manual based on the triggering cron schedule string.

bats_require_minimum_version 1.5.0

setup() {
  SCRIPT="$BATS_TEST_DIRNAME/../scripts/determine-slot.sh"
}

@test "morning cron schedule resolves to morning" {
  run "$SCRIPT" "17 13 * * *"
  [ "$status" -eq 0 ]
  [ "$output" = "morning" ]
}

@test "midday cron schedule resolves to midday" {
  run "$SCRIPT" "17 17 * * *"
  [ "$status" -eq 0 ]
  [ "$output" = "midday" ]
}

@test "evening cron schedule resolves to evening" {
  run "$SCRIPT" "17 21 * * *"
  [ "$status" -eq 0 ]
  [ "$output" = "evening" ]
}

@test "empty schedule (workflow_dispatch) resolves to manual" {
  run --separate-stderr "$SCRIPT" ""
  [ "$status" -eq 0 ]
  [ "$output" = "manual" ]
}

@test "missing argument (schedule unset) resolves to manual" {
  run --separate-stderr "$SCRIPT"
  [ "$status" -eq 0 ]
  [ "$output" = "manual" ]
}

@test "unrecognized schedule string falls back to morning" {
  run --separate-stderr "$SCRIPT" "0 0 * * *"
  [ "$status" -eq 0 ]
  [ "$output" = "morning" ]
}

@test "does not read wall-clock time" {
  run grep -o 'date' "$SCRIPT"
  [ "$status" -eq 1 ]
}

@test "cloud-scheduler trigger at 13 UTC resolves to morning" {
  run "$SCRIPT" "" "cloud-scheduler" "13"
  [ "$status" -eq 0 ]
  [ "$output" = "morning" ]
}

@test "cloud-scheduler trigger at 17 UTC resolves to midday" {
  run "$SCRIPT" "" "cloud-scheduler" "17"
  [ "$status" -eq 0 ]
  [ "$output" = "midday" ]
}

@test "cloud-scheduler trigger at 21 UTC resolves to evening" {
  run "$SCRIPT" "" "cloud-scheduler" "21"
  [ "$status" -eq 0 ]
  [ "$output" = "evening" ]
}

@test "cloud-scheduler trigger at an unexpected hour fails instead of guessing" {
  run --separate-stderr "$SCRIPT" "" "cloud-scheduler" "14"
  [ "$status" -ne 0 ]
  [ "$output" = "" ]
  [[ "$stderr" == *"cloud-scheduler"* ]]
  [[ "$stderr" == *"14"* ]]
}

@test "cloud-scheduler trigger without an hour fails" {
  run --separate-stderr "$SCRIPT" "" "cloud-scheduler"
  [ "$status" -ne 0 ]
  [ "$output" = "" ]
}

@test "datadog trigger at 13 UTC resolves to morning" {
  run "$SCRIPT" "" "datadog" "13"
  [ "$status" -eq 0 ]
  [ "$output" = "morning" ]
}

@test "datadog trigger at 17 UTC resolves to midday" {
  run "$SCRIPT" "" "datadog" "17"
  [ "$status" -eq 0 ]
  [ "$output" = "midday" ]
}

@test "datadog trigger at 21 UTC resolves to evening" {
  run "$SCRIPT" "" "datadog" "21"
  [ "$status" -eq 0 ]
  [ "$output" = "evening" ]
}

@test "datadog trigger at an unexpected hour fails instead of guessing" {
  run --separate-stderr "$SCRIPT" "" "datadog" "14"
  [ "$status" -ne 0 ]
  [ "$output" = "" ]
  [[ "$stderr" == *"datadog"* ]]
  [[ "$stderr" == *"14"* ]]
}

@test "datadog trigger without an hour fails" {
  run --separate-stderr "$SCRIPT" "" "datadog"
  [ "$status" -ne 0 ]
  [ "$output" = "" ]
}

@test "manual trigger from the Actions UI resolves to manual" {
  run --separate-stderr "$SCRIPT" "" "manual" "13"
  [ "$status" -eq 0 ]
  [ "$output" = "manual" ]
}

@test "a cron schedule wins over the trigger and hour arguments" {
  run "$SCRIPT" "17 21 * * *" "" "13"
  [ "$status" -eq 0 ]
  [ "$output" = "evening" ]
}

@test "unknown trigger fails instead of guessing" {
  run --separate-stderr "$SCRIPT" "" "cron-job-org" "13"
  [ "$status" -ne 0 ]
  [ "$output" = "" ]
  [[ "$stderr" == *"cron-job-org"* ]]
}

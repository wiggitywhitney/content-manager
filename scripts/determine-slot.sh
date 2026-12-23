#!/usr/bin/env bash
# ABOUTME: Classifies a daily-sync run as morning, midday, evening, or manual based on which
# ABOUTME: cron schedule triggered it, so a late-starting run is still classified correctly.
set -euo pipefail

# Usage: determine-slot.sh SCHEDULE [TRIGGER] [UTC_HOUR]
#   SCHEDULE  github.event.schedule: set on cron runs, empty on workflow_dispatch
#   TRIGGER   the workflow_dispatch `trigger` input: manual (Actions UI), cloud-scheduler, or datadog
#   UTC_HOUR  the hour the run started, used only for cloud-scheduler and datadog dispatches
schedule="${1:-}"
trigger="${2:-}"
utc_hour="${3:-}"

if [ -n "$schedule" ]; then
  case "$schedule" in
    "17 13 * * *")
      echo morning
      ;;
    "17 17 * * *")
      echo midday
      ;;
    "17 21 * * *")
      echo evening
      ;;
    *)
      echo "[determine-slot] Unrecognized schedule '${schedule}' — falling back to morning" >&2
      echo morning
      ;;
  esac
  exit 0
fi

case "$trigger" in
  ""|manual)
    # workflow_dispatch from the Actions UI has no schedule string
    echo manual
    ;;
  cloud-scheduler|datadog)
    # Scheduled dispatches start within seconds of the slot time, so the start hour
    # identifies the slot. Any other hour means something is wrong; fail rather than guess.
    case "$utc_hour" in
      13) echo morning ;;
      17) echo midday ;;
      21) echo evening ;;
      *)
        echo "[determine-slot] ${trigger} run started at UTC hour '${utc_hour}', which matches no slot (13, 17, 21)" >&2
        exit 1
        ;;
    esac
    ;;
  *)
    echo "[determine-slot] Unknown trigger '${trigger}' — expected manual, cloud-scheduler, or datadog" >&2
    exit 1
    ;;
esac

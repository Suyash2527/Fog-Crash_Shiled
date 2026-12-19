#!/usr/bin/env bash
# Run the scenario on AWS: start | pause | resume | stop | status. (Phase 4 replaces this with the control panel.)
# Usage (repo root): bash scripts/sim.sh start
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
REGION="${AWS_REGION:-ap-south-1}"
set_status() {
  aws dynamodb put-item --table-name fcs-state --region "$REGION" \
    --item "{\"pk\":{\"S\":\"SCENARIO\"},\"sk\":{\"S\":\"STATE\"},\"status\":{\"S\":\"$1\"}}"
  echo "scenario $1"
}
case "${1:-}" in
  start)
    CUR="$(aws dynamodb get-item --table-name fcs-state --region "$REGION" \
      --key '{"pk":{"S":"SCENARIO"},"sk":{"S":"STATE"}}' --query Item.status.S --output text 2>/dev/null || true)"
    if [[ "$CUR" == "RUNNING" || "$CUR" == "PAUSED" ]] && [[ "${2:-}" != "--force" ]]; then
      echo "a run is already $CUR; use 'stop' first, or 'start --force' if it crashed" >&2; exit 1
    fi
    set_status RUNNING
    aws lambda invoke --function-name fcs-simulator --invocation-type Event --region "$REGION" \
      --cli-binary-format raw-in-base64-out --payload '{"seconds":600}' /dev/null >/dev/null
    echo "simulator started (10 simulated minutes; the truck stops at minute 3)" ;;
  pause) set_status PAUSED ;;
  resume) set_status RUNNING ;;
  stop) set_status STOPPED ;;
  status)
    aws dynamodb get-item --table-name fcs-state --region "$REGION" \
      --key '{"pk":{"S":"SCENARIO"},"sk":{"S":"STATE"}}' --query Item.status.S --output text ;;
  *) echo "usage: bash scripts/sim.sh start|pause|resume|stop|status" >&2; exit 2 ;;
esac

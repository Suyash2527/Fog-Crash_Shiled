#!/usr/bin/env bash
# $20 monthly cost budget "fcs-20-usd" with email alerts at 50%, 80% and 100% of actual spend.
# Safe to run twice. Usage: ALERT_EMAIL=you@example.com bash scripts/budget.sh
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
: "${ALERT_EMAIL:?set ALERT_EMAIL to the address that should get budget alerts}"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/budget.json" <<JSON
{
  "BudgetName": "fcs-20-usd",
  "BudgetLimit": { "Amount": "20", "Unit": "USD" },
  "TimeUnit": "MONTHLY",
  "BudgetType": "COST"
}
JSON

notif() {
  cat <<JSON
{
  "Notification": { "NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN", "Threshold": $1, "ThresholdType": "PERCENTAGE" },
  "Subscribers": [ { "SubscriptionType": "EMAIL", "Address": "${ALERT_EMAIL}" } ]
}
JSON
}
printf '[%s,%s,%s]\n' "$(notif 50)" "$(notif 80)" "$(notif 100)" > "$TMP/notifs.json"

if OUT="$(aws budgets create-budget --account-id "$ACCOUNT_ID" --budget "file://$TMP/budget.json" \
      --notifications-with-subscribers "file://$TMP/notifs.json" 2>&1)"; then
  echo "budget fcs-20-usd created; confirm the email subscription from your inbox"
elif grep -q DuplicateRecordException <<<"$OUT"; then
  echo "budget already exists"
else
  echo "$OUT" >&2; exit 1
fi

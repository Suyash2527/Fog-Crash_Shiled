#!/usr/bin/env bash
# Delete everything Fog Crash Shield created in AWS: the SAM stack (streams, Lambdas, AppSync,
# DynamoDB, maps key, logs, audio bucket) and the Amplify app. Keeps the budget alarm.
# Usage (repo root): bash scripts/teardown.sh            (asks to confirm)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
cd "$(dirname "$0")/.."
REGION="${AWS_REGION:-ap-south-1}"
STACK="fog-crash-shield"

read -r -p "Delete stack $STACK and the Amplify app in $REGION? Type 'delete' to go on: " ANSWER
[[ "$ANSWER" == "delete" ]] || { echo "cancelled"; exit 1; }

BUCKET="$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='AudioBucketName'].OutputValue" --output text 2>/dev/null || true)"
if [[ -n "$BUCKET" && "$BUCKET" != "None" ]]; then
  echo "Emptying s3://$BUCKET"
  aws s3 rm "s3://$BUCKET" --recursive --region "$REGION" >/dev/null || true
fi

sam delete --stack-name "$STACK" --region "$REGION" --no-prompts

if [[ -f .amplify-app-id ]]; then
  aws amplify delete-app --app-id "$(cat .amplify-app-id)" --region "$REGION" >/dev/null && rm -f .amplify-app-id
  echo "Deleted the Amplify app"
fi
rm -f web/.env.local
echo "Done. Nothing from Fog Crash Shield is left running (the \$20 budget alarm stays)."

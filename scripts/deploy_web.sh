#!/usr/bin/env bash
# Build web/ and publish it with Amplify Hosting manual deployment (no GitHub connection needed).
# First run creates the Amplify app fcs-web and stores its id in .amplify-app-id (git-ignored),
# then redeploys the stack so the maps key allows the Amplify domain.
# Usage (repo root): bash scripts/deploy_web.sh
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
cd "$(dirname "$0")/.."
REGION="${AWS_REGION:-ap-south-1}"
BRANCH="main"
NEW_APP=0

if [[ ! -f .amplify-app-id ]]; then
  APP_ID="$(aws amplify create-app --name fcs-web --region "$REGION" \
    --tags project=fog-crash-shield \
    --custom-rules '[{"source":"</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|mp3)$)([^.]+$)/>","target":"/index.html","status":"200"}]' \
    --query app.appId --output text)"
  echo "$APP_ID" > .amplify-app-id
  aws amplify create-branch --app-id "$APP_ID" --branch-name "$BRANCH" --region "$REGION" >/dev/null
  NEW_APP=1
  echo "Created Amplify app $APP_ID"
fi
APP_ID="$(cat .amplify-app-id)"

if [[ "$NEW_APP" == 1 ]]; then
  echo "Redeploying the stack so the maps key allows https://$BRANCH.$APP_ID.amplifyapp.com"
  bash scripts/deploy.sh
fi

(cd web && npm ci && npm run build)
rm -f web-dist.zip
(cd web/dist && zip -qr ../../web-dist.zip .)

read -r JOB_ID UPLOAD_URL < <(aws amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" \
  --region "$REGION" --query '[jobId,zipUploadUrl]' --output text | tr -d '\r')   # aws.exe on Windows ends lines with CRLF
curl --fail --silent --show-error -H "Content-Type: application/zip" -T web-dist.zip "$UPLOAD_URL"
aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --region "$REGION" >/dev/null

echo -n "Deploying job $JOB_ID"
for _ in $(seq 1 60); do
  STATUS="$(aws amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" \
    --region "$REGION" --query job.summary.status --output text)"
  [[ "$STATUS" == "SUCCEED" || "$STATUS" == "FAILED" || "$STATUS" == "CANCELLED" ]] && break
  echo -n "."; sleep 5
done
echo " $STATUS"
echo "Live at: https://$BRANCH.$APP_ID.amplifyapp.com"

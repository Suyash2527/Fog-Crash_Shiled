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
# SPA fallback: any path that is not a real asset gets index.html. Every file type in web/dist must be
# listed, or Amplify serves index.html for it (the road .geojson, .glb models, draco .wasm, map worker .mjs).
RULES='[{"source":"</^[^.]+$|\\.(?!(css|gif|ico|jpg|jpeg|js|mjs|wasm|png|txt|svg|woff|woff2|ttf|map|json|geojson|glb|gltf|bin|hdr|webp|avif|mp3|mp4|webm)$)([^.]+$)/>","target":"/index.html","status":"200"}]'

if [[ ! -f .amplify-app-id ]]; then
  APP_ID="$(aws amplify create-app --name fcs-web --region "$REGION" \
    --tags project=fog-crash-shield \
    --custom-rules "$RULES" \
    --query app.appId --output text)"
  echo "$APP_ID" > .amplify-app-id
  aws amplify create-branch --app-id "$APP_ID" --branch-name "$BRANCH" --region "$REGION" >/dev/null
  NEW_APP=1
  echo "Created Amplify app $APP_ID"
fi
APP_ID="$(cat .amplify-app-id)"
aws amplify update-app --app-id "$APP_ID" --region "$REGION" --custom-rules "$RULES" >/dev/null   # keep the rules current

if [[ "$NEW_APP" == 1 ]]; then
  echo "Redeploying the stack so the maps key allows https://$BRANCH.$APP_ID.amplifyapp.com"
  bash scripts/deploy.sh
fi

# npm ci wipes node_modules first, which fails on Windows (and breaks the app) while a dev server
# holds a native module open; reinstall only when the lockfile changed.
if [[ ! -f web/node_modules/.package-lock.json || web/package-lock.json -nt web/node_modules/.package-lock.json ]]; then
  (cd web && npm ci)
fi
(cd web && npm run build)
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

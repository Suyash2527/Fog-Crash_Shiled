#!/usr/bin/env bash
# Build and deploy the SAM stack, then write web/.env.local from the stack outputs.
# Usage (repo root): bash scripts/deploy.sh
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
cd "$(dirname "$0")/.."

REGION="${AWS_REGION:-ap-south-1}"
STACK="fog-crash-shield"
# Browser API key expiry: 30 days out, rounded down to the day so same-day redeploys don't churn it.
EXPIRES=$(( ( $(date +%s) / 86400 + 30 ) * 86400 ))

# Demo control token: generated once, kept in a git-ignored file so redeploys reuse it.
if [[ ! -f .demo-token ]]; then
  { LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 24 > .demo-token; } || true   # tr exits on SIGPIPE
fi
OVERRIDES=("ApiKeyExpiresEpoch=${EXPIRES}" "DemoToken=$(cat .demo-token)")
if [[ -f .amplify-app-id ]]; then
  OVERRIDES+=("MapsAllowedReferer=https://main.$(cat .amplify-app-id).amplifyapp.com/*")
  OVERRIDES+=("AllowedOrigin=https://main.$(cat .amplify-app-id).amplifyapp.com")
fi

sam build -t infra/template.yaml
sam deploy --config-file "$PWD/infra/samconfig.toml" --region "$REGION" --parameter-overrides "${OVERRIDES[@]}"

out() {
  aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

echo
echo "Stack outputs:"
aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table

MAPS_KEY="$(aws location describe-key --key-name fcs-maps-key --region "$REGION" --query Key --output text)"

cat > web/.env.local <<ENV
# Written by scripts/deploy.sh. Public client keys only; this file is git-ignored.
VITE_AWS_REGION=${REGION}
VITE_EVENTS_HTTP=$(out EventsHttpDomain)
VITE_EVENTS_REALTIME=$(out EventsRealtimeDomain)
VITE_EVENTS_API_KEY=$(out EventsApiKey)
VITE_MAPS_API_KEY=${MAPS_KEY}
VITE_CONTROL_URL=$(out ControlUrl)
ENV
echo "Demo control token is in .demo-token (enter it once on the control page; never commit it)."
echo "Wrote web/.env.local"

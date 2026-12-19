#!/usr/bin/env bash
# Checks this machine is ready to deploy. Read-only: creates nothing in AWS.
# Usage (repo root): bash scripts/preflight.sh
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
REGION="${AWS_REGION:-ap-south-1}"
ok() { printf '  \033[32mok\033[0m    %s\n' "$1"; }
bad() { printf '  \033[31mfix\033[0m   %s\n' "$1"; BAD=1; }
BAD=0
echo "Tools"
for t in aws sam node npm zip curl jq; do command -v "$t" >/dev/null && ok "$t $( ($t --version 2>/dev/null || true) | head -1)" || bad "$t is missing (brew install awscli aws-sam-cli node@20 jq)"; done
command -v python3.12 >/dev/null && ok "python3.12 (sam build needs exactly this for the Lambda runtime)" || bad "python3.12 not on PATH: brew install python@3.12"
echo "AWS"
if ID="$(aws sts get-caller-identity --query Arn --output text 2>/dev/null)"; then ok "signed in as ${ID}"; else bad "not signed in: run aws configure or aws sso login"; fi
[[ "$(aws configure get region 2>/dev/null)" == "$REGION" || -n "${AWS_REGION:-}" ]] && ok "region $REGION" || bad "set the region: aws configure set region $REGION"
if aws cloudformation describe-stacks --stack-name fog-crash-shield --region "$REGION" >/dev/null 2>&1; then ok "stack fog-crash-shield exists (deploy will update it)"; else ok "stack fog-crash-shield not deployed yet"; fi
echo "Repo"
[[ -f backend/data/yamuna_expressway.geojson ]] && ok "road line present" || bad "road line missing: python scripts/build_road.py"
[[ -d .venv ]] && ok ".venv present" || bad "no .venv: python3.12 -m venv .venv && source .venv/bin/activate && pip install -r backend/requirements-dev.txt"
[[ -d web/node_modules ]] && ok "web/node_modules present" || bad "run: (cd web && npm ci)"
echo
[[ "$BAD" == 0 ]] && echo "Ready to deploy." || echo "Fix the lines marked 'fix', then run this again."
exit "$BAD"

#!/usr/bin/env bash
# Checks the scheduled shutdown without deleting anything: shows the schedule, runs the shutdown
# Lambda in dry-run mode, and asks IAM whether its role may delete every resource in the stack.
# Usage (repo root): bash scripts/shutdown_check.sh
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
REGION="${AWS_REGION:-ap-south-1}"
STACK="fog-crash-shield"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

echo "== Schedule"
aws scheduler get-schedule --name fcs-shutdown --region "$REGION" \
  --query '[ScheduleExpression,ScheduleExpressionTimezone,State]' --output text

echo "== Dry run"
aws lambda invoke --function-name fcs-shutdown --region "$REGION" --cli-binary-format raw-in-base64-out \
  --payload '{"dry_run": true}' "$TMP/out.json" >/dev/null && cat "$TMP/out.json"; echo

echo "== IAM permission check for the shutdown role"
ROLE_ARN="$(aws lambda get-function-configuration --function-name fcs-shutdown --region "$REGION" --query Role --output text)"
ACCT="$(aws sts get-caller-identity --query Account --output text)"
STACK_ID="$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" --query 'Stacks[0].StackId' --output text)"
check() {  # check <resource-arn> <action>...
  local res="$1"; shift
  aws iam simulate-principal-policy --policy-source-arn "$ROLE_ARN" --action-names "$@" --resource-arns "$res" \
    --query 'EvaluationResults[].[EvalDecision,EvalActionName]' --output text
}
{
  check "$STACK_ID" cloudformation:DeleteStack
  check "arn:aws:kinesis:$REGION:$ACCT:stream/fcs-cars" kinesis:DeleteStream
  check "arn:aws:dynamodb:$REGION:$ACCT:table/fcs-state" dynamodb:DeleteTable
  check "arn:aws:s3:::fcs-audio-$ACCT" s3:DeleteBucket s3:ListBucket
  check "arn:aws:lambda:$REGION:$ACCT:function:fcs-control" lambda:DeleteFunction lambda:DeleteFunctionUrlConfig lambda:RemovePermission
  check "*" lambda:DeleteEventSourceMapping appsync:DeleteApi appsync:DeleteChannelNamespace appsync:DeleteApiKey \
    geo:DeleteKey geo:DeleteGeofenceCollection amplify:DeleteApp cloudwatch:DeleteAlarms scheduler:DeleteSchedule logs:DeleteLogGroup
  check "arn:aws:iam::$ACCT:role/$STACK-FanoutFunctionRole-x" iam:DeleteRole iam:DetachRolePolicy iam:DeleteRolePolicy
  check "arn:aws:sqs:$REGION:$ACCT:fcs-failed-events" sqs:DeleteQueue
} | tee "$TMP/sim.txt"
if grep -qv '^allowed' "$TMP/sim.txt"; then echo "FAIL  some actions are denied"; exit 1; else echo "PASS  shutdown role can delete everything"; fi

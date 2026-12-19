#!/usr/bin/env bash
# Quick health check of the deployed stack. Usage (repo root): bash scripts/status.sh
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
REGION="${AWS_REGION:-ap-south-1}"
STACK="fog-crash-shield"

echo "== Stack"
aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query 'Stacks[0].[StackStatus,LastUpdatedTime]' --output text

echo "== Kinesis streams"
for s in fcs-cars fcs-hazards; do
  aws kinesis describe-stream-summary --stream-name "$s" --region "$REGION" \
    --query 'StreamDescriptionSummary.[StreamName,StreamStatus,OpenShardCount]' --output text
done

echo "== Scenario state (fcs-state SCENARIO/STATE)"
aws dynamodb get-item --table-name fcs-state --region "$REGION" \
  --key '{"pk":{"S":"SCENARIO"},"sk":{"S":"STATE"}}' --output json --query Item || true

echo "== Fan-out log, last 5 minutes"
aws logs tail /aws/lambda/fcs-fanout --since 5m --region "$REGION" 2>/dev/null | tail -10
echo "== Simulator log, last 15 minutes"
aws logs tail /aws/lambda/fcs-simulator --since 15m --region "$REGION" 2>/dev/null | tail -5

echo "== Scheduled shutdown (Asia/Kolkata)"
aws scheduler get-schedule --name fcs-shutdown --region "$REGION" --query '[ScheduleExpression,State]' --output text 2>/dev/null || echo "no schedule"
echo "== Alarms"
aws cloudwatch describe-alarms --alarm-name-prefix fcs- --region "$REGION" \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
echo "== Failed events parked in fcs-failed-events"
Q="$(aws sqs get-queue-url --queue-name fcs-failed-events --region "$REGION" --query QueueUrl --output text 2>/dev/null)"
[[ -n "$Q" ]] && aws sqs get-queue-attributes --queue-url "$Q" --attribute-names ApproximateNumberOfMessages --region "$REGION" --query Attributes --output text

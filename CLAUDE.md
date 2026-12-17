# Fog Crash Shield: rules for Claude Code
- Plan: docs/PLAN.md. Work one task at a time; tick its boxes.
- Region ap-south-1. Stack fog-crash-shield. All AWS resources live in infra/template.yaml. Never create resources by hand except where PLAN.md says so.
- Commit after every task with a conventional message (feat:, fix:, chore:, docs:, test:). Never rewrite history, squash, rebase or force-push.
- Never commit secrets, .env files, or AWS account IDs.
- Pure logic lives in backend/fcs and has pytest tests. Lambdas are thin.
- Before saying a task is done, run its acceptance check and show the output.
- Anything that costs money beyond the SAM stack, or needs a console click, stop and ask.

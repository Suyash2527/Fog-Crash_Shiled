# Keeping AWS spend near zero

Plan: **nothing runs in AWS until Saturday morning, and everything is deleted on Sunday night after the video is recorded.** All UI and testing work before that runs on the local simulator, which costs nothing.

## What actually costs money

| Item | Cost (ap-south-1, approx.) | How we keep it small |
|---|---|---|
| Kinesis, 2 streams × 1 provisioned shard | about $0.03 an hour for both, charged even when idle | The only standing cost. Deploy Saturday, tear down Sunday: about 36 hours, so about $1. Provisioned 1-shard is cheaper than on-demand mode, which also bills per stream-hour. |
| Lambda | Free tier (1M requests, 400k GB-s a month) | The simulator only runs when we press Start (10 simulated minutes); arm64 is about 20% cheaper |
| AppSync Events | about $1 per million operations | A 10-minute run is about 2,000 publishes |
| DynamoDB on-demand | Cents | A handful of reads per second during a run |
| Amazon Location (map tiles, Routes, geofences) | Pay per request; one demo run is a few thousand tile loads | Tiles are cached by the browser; the road line is fetched once and committed |
| Polly (Phase 3) | Free tier 1M neural characters (first 12 months), then $16 per million | Each warning is about 50 characters; cache clips in S3 |
| Amplify Hosting | Pennies for a static site | Manual zip deploys, no build minutes |
| CloudWatch Logs | 7-day retention set in the template | |

Expected total for the event: **$1 to $5**, far under the $20 budget alarm.

## The routine

1. **Thu to Fri:** local only (`python -m functions.simulator.serve` + `npm run dev`). $0.
2. **Saturday morning:** `bash scripts/budget.sh`, `bash scripts/smoke.sh`, `bash scripts/deploy.sh`, `bash scripts/deploy_web.sh`.
3. **Between runs:** `bash scripts/sim.sh stop`. Nothing else runs by itself.
4. **Sunday, once the video is uploaded:** `bash scripts/teardown.sh`. This deletes the stack, the bucket contents and the Amplify app, which stops every charge. The repo and video don't need AWS to stay up.

If we want the live link to stay up for judges after Sunday, keep only the Amplify site: it would show the "no live feed" state, so the video remains the real demo.

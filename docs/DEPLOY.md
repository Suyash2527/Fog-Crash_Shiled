# Deploy Fog Crash Shield (Phase 1) from a Mac

About 15 to 20 minutes, most of it waiting for CloudFormation. Everything goes to `ap-south-1` (Mumbai) in one stack, `fog-crash-shield`. Run every command from the repo root.

## 0. Get the code (2 min)

```bash
git clone https://github.com/suyash2527/fog-crash_shiled.git && cd fog-crash_shiled   # first time
git fetch origin && git checkout claude/project-thread-b6lxjl                         # phase 1 branch
```

## 1. Tools and sign-in (2 min, skip what you have)

```bash
brew install awscli aws-sam-cli python@3.12 node@20 jq
aws configure            # or: aws sso login --profile <name> && export AWS_PROFILE=<name>
aws configure set region ap-south-1

python3.12 -m venv .venv && source .venv/bin/activate && pip install -r backend/requirements-dev.txt
(cd web && npm ci)

bash scripts/preflight.sh        # read-only; every line should say "ok"
```

### On Windows

Install with winget (`Amazon.AWSCLI`, `Amazon.SAM-CLI`, `Python.Python.3.12`, `OpenJS.NodeJS.LTS`, `jqlang.jq`) and Git for Windows, then run every `bash scripts/...` command below in **Git Bash**. The scripts source `scripts/win-env.sh`, which finds SAM, jq and Python 3.12, adds a small `zip` stand-in and keeps `/aws/lambda/...` names intact. Nothing else changes.

## 2. Budget alarm and region smoke test (3 min)

```bash
ALERT_EMAIL="<your email>" bash scripts/budget.sh   # $20/month budget, alerts at 50/80/100%; confirm the email
bash scripts/smoke.sh                               # expect five PASS lines; it deletes what it creates
```

If a line says FAIL, stop and send the output: that service may need `us-east-1` instead.

## 3. The real road line (1 min)

```bash
python scripts/build_road.py --out backend/data/yamuna_expressway.geojson
```

Expect 160 to 170 km. If it prints a warning, run it again with `--via-mathura`.

## 4. Deploy the stack (8 to 12 min)

```bash
bash scripts/deploy.sh
```

It builds the Lambdas, deploys the SAM stack, prints the outputs and writes `web/.env.local` (public client keys only, git-ignored).

## 5. Watch cars move (2 min)

```bash
(cd web && npm run dev)          # open http://localhost:5173 in a second terminal window
bash scripts/sim.sh start        # 10 simulated minutes; the truck stops at km 127 at minute 3
bash scripts/status.sh           # fan-out logs should show about one batch of 50 cars a second
```

The header should say **Live · AWS · AppSync Events** and 50 dots glide along the expressway.

## 6. Put it online (3 min)

```bash
bash scripts/deploy_web.sh       # prints https://main.<appId>.amplifyapp.com
```

The first run creates the Amplify app and redeploys the stack once so the maps key allows the new domain.

## Stopping and cost

```bash
bash scripts/sim.sh stop         # stops the simulator; nothing else runs on its own
```

Standing cost while deployed is under $1 a day, almost all of it the two Kinesis shards. Once the video is uploaded, remove everything with `bash scripts/teardown.sh`. See [`COST.md`](COST.md).

## If something fails

| Symptom | Fix |
|---|---|
| `sam build`: "Binary validation failed for python3.12" | `brew install python@3.12`, open a new terminal |
| Deploy fails on `AWS::AppSync::Api` or `AWS::Location::APIKey` | Update the CLIs (`brew upgrade awscli aws-sam-cli`) and rerun `deploy.sh` |
| Map shows a plain dark background | `web/.env.local` has no `VITE_MAPS_API_KEY`: rerun `deploy.sh` |
| Header stuck on "Reconnecting" | Check `VITE_EVENTS_*` in `web/.env.local`; the API key lasts 30 days, `deploy.sh` refreshes it |
| `sim.sh start` says a run is already RUNNING | `bash scripts/sim.sh stop`, then start again |

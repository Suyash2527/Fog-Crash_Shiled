# Fog Crash Shield: Claude Code build plan (Winter Hacks 2026)

> **For Claude Code:** this file is your brief for the whole build. Save it in the repo as `docs/PLAN.md`, then work phase by phase. Use `superpowers:executing-plans` (or `superpowers:subagent-driven-development`) if those skills are installed. Steps use checkboxes (`- [ ]`); tick them in `docs/PLAN.md` as you go. Before any frontend work, invoke the `premium-design-thinking` skill if it is installed, otherwise `frontend-design`.
>
> **For the team (CodeVerse):** open Claude Code in the empty `fog-crash-shield` repo and paste: *"Read docs/PLAN.md. We are on Phase N. Do it task by task, run every acceptance check, commit after each task, and stop and ask me before anything that creates AWS resources outside the SAM stack, spends money beyond the budget, or needs a console click."*

**Goal:** a phone web app that warns drivers by voice, with a safe speed and a countdown, before they reach a sudden stop hidden in fog, shown live on a simulated 50-car Yamuna Expressway scenario running on AWS.

**Architecture:** a Python simulator streams 50 car positions a second into Kinesis. A Lambda with a 10-second tumbling window spots a sudden slowdown per 500 m road segment and writes a hazard to a second Kinesis stream. A hazard Lambda turns it into an Amazon Location geofence on that carriageway; a driver Lambda calls Location `ForecastGeofenceEvents` for the driver's car, works out a safe speed from fog visibility, and has Polly speak it. AppSync Events pushes cars, hazards and driver advisories to the browser over WebSockets. Managed Flink can replace the Lambda detector as a stretch goal.

**Tech stack:** AWS SAM (Python 3.12 Lambdas, boto3), Kinesis Data Streams, Lambda tumbling windows, DynamoDB, Amazon Location (Maps v2, Routes v2, geofences, ForecastGeofenceEvents), Amazon Polly (neural voice Kajal, en-IN and hi-IN), AWS AppSync Events, S3, Amplify Hosting. Web: Vite, React 18, TypeScript, MapLibre GL JS 5, Tailwind CSS 4, Motion, `aws-amplify` (Events client). Tests: pytest, Vitest.

**Spec:** the team's design doc "Fog Crash Shield: Winter Hacks build plan" (13 Dec 2026). The parts the build needs are copied into this file, so this file is enough on its own.

---

## 0. Ground rules from the event (read first)

These come from the Winter Hacks rules page, read on 17 Dec 2026. Breaking the first two disqualifies the team.

- **Only work started after the hackathon opened counts.** The event runs 17 Dec 8 AM to 20 Dec midnight IST. Write every line in this repo now. Don't copy code from earlier CodeVerse projects. Open-source libraries and starter templates are fine if credited.
- **The repo's commit history must match the event dates.** Never backdate, squash, rebase or force-push. Make the first commit today and commit small and often.
- **The demo video must show AWS working.** Mentioning AWS only in the writeup doesn't count.
- **Submission (one per team, on the hackathon's form, before 20 Dec midnight IST):** a public repo; a YouTube video of 3 minutes or less, public or unlisted, that opens in a signed-out browser; a short writeup covering the problem, the build, where AWS fits, and every AI coding tool used.
- **Judging:** idea and impact, AWS integration, design and usability, execution, demo video. Judges see only what's submitted; there's no live demo.
- A live link is not required, but we deploy one anyway because it makes the video easy to shoot.

## Global constraints

- Region: `ap-south-1` (Mumbai) for everything. If one service fails the Phase 0 smoke test there, move only that piece to `us-east-1` and note it in the README.
- Stack name `fog-crash-shield`; every resource name starts with `fcs-`; every resource is tagged `project=fog-crash-shield`.
- Budget: alert at $20 total. Expected spend for the event is $5 to $25.
- Python 3.12 for all Lambdas; one shared package in `backend/` (no layers). Node 20+ for the web app.
- Kinesis streams: provisioned mode, 1 shard each, 24-hour retention.
- AppSync Events: one API `fcs-events`, namespace `fcs`, channels `/fcs/cars`, `/fcs/hazards`, `/fcs/driver`, `/fcs/pipeline`. Publishing uses `AWS_IAM` (Lambdas sign with SigV4); connecting and subscribing use `API_KEY` (the browser).
- AppSync Events HTTP publish takes at most 5 events per request; each event is a JSON string. Send all 50 cars as one event.
- Location geofence `GeofenceProperties`: at most 3 keys, values at most 40 characters. We use `dir`, `km`, `vis`.
- `ForecastGeofenceEvents` ignores heading, so it also forecasts zones on the opposite carriageway. Always drop forecasts whose zone `dir` differs from the driver's direction.
- Scenario constants (from the design doc): 50 cars; 35 on the Agra to Noida side (`dir="N"`), 15 on the Noida to Agra side (`dir="S"`); buses and trucks 60 to 80 km/h, cars 80 to 100 km/h; fog 40 m visibility from km 120 to km 135; at minute 3 a truck brakes hard near km 127 on the `N` side; the driver car (`car_id="driver"`) starts a few km behind it on the `N` side.
- Detection rule: per 500 m segment and direction, flag a hazard when the 10-second average speed is under 30 km/h **and** more than 40% below the previous 60-second average. Clear it when the segment's average stays over 50 km/h for 30 seconds. All four numbers live in `backend/fcs/config.py`.
- Safe speed: the speed at which a driver can stop within the visibility distance, with 1.5 s reaction time and friction 0.4 (damp road), g = 9.81. `v = mu*g*(-t + sqrt(t^2 + 2*d/(mu*g)))`. Expected: 30 m gives about 38 km/h, 50 m about 53 km/h, 100 m about 82 km/h. Advised speed = the lower of that and the zone's traffic speed, rounded down to a multiple of 5, never below 20.
- One spoken warning per zone, repeated only if the driver is still above the advised speed 10 seconds later.
- Secrets: no AWS keys in the repo. The AppSync API key and the Location API key are public client keys by design and go in `web/.env.local` (git-ignored); restrict the Location key to `geo-maps` actions.
- Team name on every doc and slide: **CodeVerse**.

## Review focus

The failure modes most likely to bite in the demo, each with a test in the task that owns it:

1. **Opposite carriageway:** a driver going `S` must never be warned about a `N` zone (Task 7, `test_forecast_filters_other_direction`).
2. **Zones that never clear:** a recovered segment must remove its geofence and its map polygon, and Reset must clear everything (Task 5, `test_detector_clears_after_recovery`; Task 9, `test_reset_clears_zones`).
3. **Phone audio blocked:** mobile browsers block sound until a tap. The driver screen must have a Start drive button that unlocks audio before any warning (Task 8).
4. **WebSocket drops:** the map must reconnect and resubscribe on its own after a network blip or a laptop sleep (Task 4, `reconnects with capped backoff`).
5. **Double simulator:** pressing Start twice must not start two simulators (Task 9, `test_start_is_idempotent`).

---

## Repo layout

```
fog-crash-shield/
├── CLAUDE.md                     # short project rules for Claude Code (Task 0.2)
├── README.md                     # judges read this first
├── LICENSE                       # MIT
├── docs/
│   ├── PLAN.md                   # this file
│   ├── architecture.md           # diagram (Mermaid) + one paragraph per service
│   ├── writeup.md                # submission writeup draft
│   └── video-script.md
├── infra/
│   ├── template.yaml             # SAM: every AWS resource
│   └── samconfig.toml
├── backend/
│   ├── fcs/                      # shared package, imported by every Lambda
│   │   ├── config.py             # all tunable numbers
│   │   ├── models.py             # CarPosition, Hazard, Advisory dataclasses
│   │   ├── road.py               # load GeoJSON line, km <-> lat/lng, bearing
│   │   ├── safe_speed.py
│   │   ├── detect.py             # pure detection rule
│   │   ├── zones.py              # corridor polygon for one carriageway
│   │   ├── advisory.py           # forecast filtering + advisory text (en, hi)
│   │   ├── appsync.py            # SigV4 publish to AppSync Events
│   │   └── sim/                  # traffic model (pure) + scenario
│   ├── functions/
│   │   ├── simulator/app.py
│   │   ├── fanout/app.py
│   │   ├── detector/app.py
│   │   ├── hazard/app.py
│   │   ├── driver/app.py
│   │   └── control/app.py
│   ├── data/yamuna_expressway.geojson
│   ├── requirements-dev.txt      # pytest, boto3, botocore
│   └── tests/
├── scripts/                      # every one is runnable from the repo root
│   ├── bootstrap.sh  budget.sh  smoke.sh  build_road.py
│   ├── deploy.sh  deploy_web.sh  status.sh
│   ├── stop_all.sh  teardown.sh
└── web/                          # Vite + React + TS
    └── src/
        ├── app/ (routes: ControlRoom.tsx, Drive.tsx)
        ├── map/ (MapView.tsx, layers/cars.ts, layers/zones.ts, layers/fog.ts)
        ├── realtime/events.ts    # AppSync Events connect + subscribe + reconnect
        ├── ui/ (PipelineStrip.tsx, HazardFeed.tsx, ScenarioPanel.tsx, SpeedDial.tsx)
        └── styles/tokens.css
```

---

## Phase plan and dates

| When (IST) | Phase | Done means |
|---|---|---|
| Thu 17 Dec, now to 1:30 PM | 0. Setup | Repo scaffolded, first commit pushed, budget alarm on, smoke test passes |
| Thu 17 Dec, to 6 PM | 1. Cars on a live map | 50 cars move on the deployed map, fed by Kinesis and AppSync Events |
| Thu 17 Dec, to 11 PM | 2. Detection | The km 127 stop turns into a red danger zone on the map within 20 s, and clears on recovery |
| Fri 18 Dec | No build | Other hackathon. Run `scripts/stop_all.sh` Thursday night |
| Sat 19 Dec, to 2 PM | 3. Driver warning | The driver phone speaks "Fog crash ahead in 900 metres. Slow to 40." with a countdown |
| Sat 19 Dec, to 8 PM | 4. Premium UI + pipeline view | Control room and driver screen are finished; the AWS pipeline strip lights up live |
| Sat 19 Dec, evening | 5. Stretch | Managed Flink detector **or** Location tracker + EventBridge layer, only if Phase 4 is done |
| Sun 20 Dec, to 5 PM | 6. Ship | Five clean scenario runs, README, writeup, video recorded |
| Sun 20 Dec, by 9 PM | Submit | Form submitted, three hours before the deadline; then `scripts/stop_all.sh` |

If Phase 2 slips past midnight on Thursday, cut the hazard-to-geofence step and publish hazards straight to the map; geofences move to Saturday morning.

---

## Phase 0: Setup (Thursday, about 45 minutes)

### Task 0.1: Tools and account (a team member, in the Mac terminal)

Claude Code doesn't create accounts or credentials, so these steps are run by hand in the terminal.

- [ ] **Install tools**

```bash
brew install awscli aws-sam-cli python@3.12 node@20 gh jq
aws --version && sam --version && python3.12 --version && node --version
```

- [ ] **Sign the CLI in to the event AWS account** (an IAM user or IAM Identity Center; never the root keys)

```bash
aws configure            # or: aws configure sso
aws configure set region ap-south-1
aws sts get-caller-identity
```

Expected: your account ID prints.

- [ ] **Clone the repo**

```bash
gh repo clone Suyash2527/fog-crash-shield ~/code/fog-crash-shield && cd ~/code/fog-crash-shield
```

### Task 0.2: Scaffold and first commit

**Files:** create `CLAUDE.md`, `README.md` (title, one-line pitch, "Built during Winter Hacks 2026 by team CodeVerse", "Status: in progress"), `LICENSE` (MIT), `.gitignore` (Python, Node, `.aws-sam/`, `web/.env.local`, `.amplify-app-id`, `.DS_Store`), `.editorconfig`, `docs/PLAN.md` (this file), empty `backend/fcs/__init__.py`, `backend/requirements-dev.txt` (`pytest`, `boto3`).

`CLAUDE.md` holds exactly these rules:

```markdown
# Fog Crash Shield: rules for Claude Code
- Plan: docs/PLAN.md. Work one task at a time; tick its boxes.
- Region ap-south-1. Stack fog-crash-shield. All AWS resources live in infra/template.yaml. Never create resources by hand except where PLAN.md says so.
- Commit after every task with a conventional message (feat:, fix:, chore:, docs:, test:). Never rewrite history, squash, rebase or force-push.
- Never commit secrets, .env files, or AWS account IDs.
- Pure logic lives in backend/fcs and has pytest tests. Lambdas are thin.
- Before saying a task is done, run its acceptance check and show the output.
- Anything that costs money beyond the SAM stack, or needs a console click, stop and ask.
```

- [ ] **Create the files above and a Python venv**

```bash
python3.12 -m venv .venv && source .venv/bin/activate && pip install -r backend/requirements-dev.txt
```

- [ ] **First commit and push (today's timestamp proves the start)**

```bash
git add -A && git commit -m "chore: scaffold Fog Crash Shield for Winter Hacks 2026" && git push -u origin main
git log --format='%h %ad %s' --date=iso
```

Expected: one commit dated 2026-12-17.

### Task 0.3: Budget alarm and smoke test

**Files:** create `scripts/budget.sh`, `scripts/smoke.sh`.

- [ ] **`scripts/budget.sh`** reads `ALERT_EMAIL` from the environment and creates a $20 monthly cost budget named `fcs-20-usd` with email alerts at 50%, 80% and 100% actual spend, using `aws budgets create-budget` with JSON written by heredoc. It must be safe to run twice (catch `DuplicateRecordException` and print "budget already exists").

```bash
export ALERT_EMAIL="<your email>" && bash scripts/budget.sh
aws budgets describe-budgets --account-id "$(aws sts get-caller-identity --query Account --output text)" --query 'Budgets[].BudgetName'
```

Expected: `["fcs-20-usd"]`. Confirm the email subscription from the inbox.

- [ ] **`scripts/smoke.sh`** proves every risky service works in `ap-south-1` and cleans up after itself, printing PASS or FAIL per line:
  1. Create geofence collection `fcs-smoke`, put a 200 m circle geofence, call `aws location forecast-geofence-events` with a device 1 km away at 60 km/h and a 3-minute horizon, expect one `ENTER` event, delete the collection.
  2. `aws geo-routes calculate-routes` from Greater Noida to Agra with `--travel-mode Car`, expect a route.
  3. `aws polly synthesize-speech --engine neural --voice-id Kajal --language-code hi-IN` to a temp mp3, expect a file over 1 KB.
  4. `aws appsync list-apis --api-type EVENTS` returns without error.
  5. `aws kinesisanalyticsv2 list-applications` returns without error (only matters for the Flink stretch).

```bash
bash scripts/smoke.sh
```

Expected: five PASS lines. Any FAIL: note it in `docs/PLAN.md` under "Region exceptions" and use `us-east-1` for that one piece.

- [ ] **Commit:** `chore: add budget alarm and region smoke test`

---

## Phase 1: Cars on a live map (Thursday afternoon)

### Task 1: Road line and road maths

**Files:** create `scripts/build_road.py`, `backend/data/yamuna_expressway.geojson`, `backend/fcs/road.py`, `backend/fcs/config.py`, `backend/tests/test_road.py`.

**Interfaces (produces):**
- `class Road` with `Road.load(path: str | None = None) -> Road` (defaults to the bundled GeoJSON), `length_km: float`, `point_at(km: float, dir: str) -> tuple[float, float]` returning `(lng, lat)`, `bearing_at(km: float, dir: str) -> float` in degrees, `slice(km_from: float, km_to: float) -> list[tuple[float, float]]`.
- `km` always counts from the Greater Noida end. `dir="S"` drives towards higher km (Noida to Agra); `dir="N"` towards lower km. Each carriageway is offset 8 m to its own left of the centre line (India drives on the left), so `point_at(km, "N") != point_at(km, "S")`.

- [ ] **Write `build_road.py`:** call Location Routes v2 with boto3 client `geo-routes`, `calculate_routes(Origin=[lng, lat], Destination=[lng, lat], TravelMode="Car", LegGeometryFormat="Simple")` from the expressway's Greater Noida end (Zero Point) to its Agra end, join every leg's `Geometry.LineString`, simplify to about one point per 100 m, and write a GeoJSON `LineString` with `properties.length_km`. Print the length.

```bash
python scripts/build_road.py --out backend/data/yamuna_expressway.geojson
```

Expected: length between 160 and 170 km. Open the file in geojson.io and check it follows the expressway past Mathura. If Routes picks another road, add a waypoint on the expressway near Mathura and rerun. If Routes is unavailable, trace the line from OpenStreetMap instead and credit OSM (ODbL) in the README.

- [ ] **Write the failing tests** in `test_road.py`:
  - `test_length_matches_geojson`: `abs(road.length_km - geojson_length) < 0.5`
  - `test_point_at_ends`: `point_at(0, "S")` is within 30 m of the first coordinate; `point_at(road.length_km, "S")` within 30 m of the last
  - `test_carriageways_are_apart`: distance between `point_at(127, "N")` and `point_at(127, "S")` is between 10 and 25 m
  - `test_bearing_flips_with_direction`: `abs(((bearing_at(127,"N") - bearing_at(127,"S")) % 360) - 180) < 5`
  - `test_km_is_clamped`: `point_at(-5, "S") == point_at(0, "S")`

- [ ] **Run:** `pytest backend/tests/test_road.py -v`, expect failures, then implement `road.py` with haversine distances and linear interpolation (no shapely; Lambdas stay dependency-free), then rerun and expect PASS.
- [ ] **Commit:** `feat: Yamuna Expressway road line from Amazon Location Routes`

### Task 2: Traffic simulator (pure model plus local runner)

**Files:** create `backend/fcs/models.py`, `backend/fcs/sim/model.py`, `backend/fcs/sim/scenario.py`, `backend/functions/simulator/app.py`, `backend/tests/test_sim.py`.

**Interfaces:**
- Consumes: `Road` (Task 1).
- Produces:
  - `@dataclass CarPosition(car_id: str, ts: float, lng: float, lat: float, km: float, dir: str, speed_kmh: float, kind: str, visibility_m: int)`, with `to_json() -> str` and `from_json(s) -> CarPosition`. `kind` is `"car" | "bus" | "truck" | "driver"`.
  - `class Scenario` with `Scenario.default(seed: int = 7)`, `step(dt_s: float = 1.0) -> list[CarPosition]`, `elapsed_s: float`, `set_fog(km_from: float, km_to: float, visibility_m: int)`, `set_driver_advisory(speed_kmh: float | None)`.
  - Car following: each car keeps at least a 2-second gap to the car ahead in its lane and direction; it brakes up to 6 m/s² and accelerates up to 1.5 m/s². The trigger truck brakes at 8 m/s² to 0 at `elapsed_s == 180` near km 127 on `N`, stays stopped for 240 s, then moves off.
  - The driver car holds 90 km/h unless `set_driver_advisory` gives a speed, which it reaches at 3 m/s².

- [ ] **Write failing tests:**
  - `test_fifty_cars`: `len(Scenario.default().step()) == 50`; 35 have `dir == "N"`; exactly one has `car_id == "driver"`
  - `test_no_overtaking_through_cars`: after 300 steps, in each direction, no car's km has passed through the car ahead of it in the same lane
  - `test_stop_ripples_back`: after 240 steps (one minute after the brake), the average speed of `N` cars between km 127 and km 129.5 is under 30 km/h
  - `test_driver_obeys_advisory`: with `set_driver_advisory(40)`, the driver's speed is at most 41 km/h within 20 steps
  - `test_fog_sets_visibility`: a car at km 125 reports `visibility_m == 40`; a car at km 100 reports `visibility_m == 1000`
- [ ] **Run, implement, rerun to PASS.** One line on approach: keep cars in per-direction lists sorted by travel order and update each car from the one ahead of it.
- [ ] **Add a local runner** to `functions/simulator/app.py`: `python -m functions.simulator.app --local --seconds 30` prints one summary line a second (count, mean speed, min speed near km 127).
- [ ] **Commit:** `feat: 50-car fog traffic simulator with car-following`

### Task 3: First SAM stack (streams, state table, AppSync Events, fan-out)

**Files:** create `infra/template.yaml`, `infra/samconfig.toml`, `backend/fcs/appsync.py`, `backend/functions/fanout/app.py`, `scripts/deploy.sh`, `scripts/status.sh`, `backend/tests/test_appsync.py`.

**Resources in `template.yaml` now:**
- `CarStream` (`fcs-cars`) and `HazardStream` (`fcs-hazards`): `AWS::Kinesis::Stream`, `StreamModeDetails: PROVISIONED`, `ShardCount: 1`.
- `StateTable` (`fcs-state`): DynamoDB on-demand, `pk` (S) + `sk` (S), TTL attribute `expires_at`.
- `AudioBucket` (`fcs-audio-<AccountId>`): private, lifecycle deletes objects after 7 days. Output its name as `AudioBucketName`.
- `EventsApi`: `AWS::AppSync::Api` with `EventConfig`: `AuthProviders` `API_KEY` and `AWS_IAM`; `ConnectionAuthModes` and `DefaultSubscribeAuthModes` `API_KEY`; `DefaultPublishAuthModes` `AWS_IAM`.
- `EventsNamespace`: `AWS::AppSync::ChannelNamespace`, `Name: fcs`.
- `EventsApiKey`: `AWS::AppSync::ApiKey` that expires 30 days after deploy (parameter `ApiKeyExpiresEpoch`, set by `deploy.sh`).
- `SimulatorFunction` (timeout 900 s, 256 MB), `FanoutFunction` (Kinesis event source on `CarStream`, batch size 100, `MaximumBatchingWindowInSeconds: 1`, `StartingPosition: LATEST`).
- Globals: `Runtime: python3.12`, `CodeUri: ../backend/`, `Architectures: [arm64]`, `Tags: {project: fog-crash-shield}`, environment `EVENTS_HTTP_DOMAIN`, `STATE_TABLE`, `CAR_STREAM`, `HAZARD_STREAM`.
- Outputs: `EventsHttpDomain`, `EventsRealtimeDomain`, `EventsApiKey`, `CarStreamName`, `AudioBucketName`.

**Interfaces (produces):** `publish(channel: str, events: list[dict]) -> None` in `fcs/appsync.py`: POSTs to `https://{EVENTS_HTTP_DOMAIN}/event`, body `{"channel": channel, "events": [json.dumps(e) for e in batch]}`, splitting into requests of at most 5 events, signed with `botocore.auth.SigV4Auth` for service `appsync` in the Lambda's region. Raises `PublishError` on a non-2xx response. Uses `urllib`, not `requests`.

- [ ] **Write failing tests** (`test_appsync.py`, with `urllib.request.urlopen` monkeypatched):
  - `test_batches_of_five`: publishing 12 events makes 3 requests with 5, 5 and 2 events
  - `test_events_are_json_strings`: every item in the posted `events` list is a `str` that `json.loads` back to the original dict
  - `test_request_is_signed`: the request has an `Authorization` header starting with `AWS4-HMAC-SHA256`
- [ ] **Implement `publish`, then the fan-out Lambda:** decode the Kinesis batch, keep only the latest position per `car_id`, publish one event `{"type": "cars", "ts": ..., "cars": [...]}` to `/fcs/cars`, and one `{"type": "pipeline", "stage": "kinesis", "n": <records>}` to `/fcs/pipeline`.
- [ ] **Simulator Lambda handler:** runs `Scenario` for up to 600 simulated seconds at 1 Hz real time, calling `PutRecords` once a second with all 50 positions (partition key `car_id`), and every tick reads `pk="SCENARIO", sk="STATE"` from `fcs-state` so it can pause or stop. Stops itself at 840 s of wall time so it never hits the 900 s timeout. Allow `--local --kinesis` mode to send to the real stream from the laptop.
- [ ] **`scripts/deploy.sh`:** `sam build -t infra/template.yaml && sam deploy --config-file infra/samconfig.toml`, then prints the stack outputs and writes `web/.env.local` from them (`VITE_EVENTS_HTTP`, `VITE_EVENTS_REALTIME`, `VITE_EVENTS_API_KEY`, `VITE_AWS_REGION`).
- [ ] **Deploy and check**

```bash
bash scripts/deploy.sh
(cd backend && python -m functions.simulator.app --local --kinesis --seconds 60)
aws logs tail /aws/lambda/fcs-fanout --since 5m --region ap-south-1 | tail -20
```

Expected: fan-out logs show about one batch a second of 50 cars, with no `PublishError`. In the AppSync console's Pub/Sub editor, subscribing to `/fcs/cars` shows car batches arriving (this is also a good video shot).
- [ ] **Commit:** `feat: Kinesis to AppSync Events fan-out with SAM`

### Task 4: Web app with a live map

**Files:** create the Vite app in `web/`, `web/src/realtime/events.ts`, `web/src/map/MapView.tsx`, `web/src/map/layers/cars.ts`, `web/src/styles/tokens.css`, `web/src/realtime/events.test.ts`. Add `AWS::Location::APIKey` (`fcs-maps-key`, `AllowActions: ["geo-maps:*"]`, `AllowResources: ["arn:aws:geo-maps:ap-south-1::provider/default"]`, `NoExpiry: true`, `AllowReferers` for `http://localhost:5173/*` and the Amplify domain once known) to the template, output its key value, and write `VITE_MAPS_API_KEY` from `deploy.sh`.

```bash
npm create vite@latest web -- --template react-ts && cd web
npm i maplibre-gl aws-amplify motion react-router-dom @fontsource-variable/geist @fontsource-variable/geist-mono
npm i -D tailwindcss @tailwindcss/vite vitest
```

**Interfaces (produces):**
- `connectChannel(channel: string, onData: (data: unknown) => void): () => void` in `realtime/events.ts`. Uses `Amplify.configure({ API: { Events: { endpoint: "https://<VITE_EVENTS_HTTP>/event", region, defaultAuthMode: "apiKey", apiKey } } })` and `events.connect(channel)` from `aws-amplify/data`. On close or error it retries with backoff of 1, 2, 4, then 8 s (capped) and resubscribes. Returns an unsubscribe function.
- Map style URL: `https://maps.geo.ap-south-1.amazonaws.com/v2/styles/Monochrome/descriptor?key=${key}&color-scheme=Dark`.

- [ ] **Failing test** `events.test.ts`: `reconnects with capped backoff` (mock the Amplify channel to error three times; expect retry delays `[1000, 2000, 4000]` and a fourth successful subscribe).
- [ ] **Implement** the map: a full-screen MapLibre map centred on km 127, the road line as a thin line layer, cars as a GeoJSON circle layer updated from `/fcs/cars` with `setData` (no React re-render per tick), colour by speed (see design tokens), radius 4 px for cars and 6 px for buses and trucks, the driver car as a ring. Smooth movement: interpolate positions over the 1 s between batches with `requestAnimationFrame`.
- [ ] **Run locally**

```bash
cd web && npm run dev
```

Expected: with the simulator running, 50 dots glide along the expressway, and turning Wi-Fi off and on reconnects within 10 s.
- [ ] **Deploy the web app.** `scripts/deploy_web.sh` builds `web/`, zips `dist/`, and uses Amplify Hosting manual deployment (no GitHub connection needed): `aws amplify create-app --name fcs-web` (first run only; store the app ID in `.amplify-app-id`, git-ignored), `create-branch --branch-name main`, `create-deployment`, upload the zip with `curl -T` to the returned `zipUploadUrl`, then `start-deployment`. Print the `https://main.<appId>.amplifyapp.com` URL and add it to `AllowReferers`.

```bash
bash scripts/deploy_web.sh
```

Expected: the cars move on the deployed URL, on a phone too.
- [ ] **Commit:** `feat: live MapLibre map on Amazon Location with AppSync Events`

---

## Phase 2: Detection and danger zones (Thursday evening)

### Task 5: Detector Lambda (tumbling window)

**Files:** create `backend/fcs/detect.py`, `backend/functions/detector/app.py`, `backend/tests/test_detect.py`; add `DetectorFunction` to the template with a Kinesis event source on `CarStream`, `TumblingWindowInSeconds: 10`, `BatchSize: 500`, `StartingPosition: LATEST`, and a SAM parameter `DetectorMode` (`lambda` | `flink`, default `lambda`) that sets the event source mapping's `Enabled`.

Note: a tumbling window's state is dropped when the window closes, so the 60-second history per segment lives in `fcs-state` (`pk="SEG#<dir>#<seg>"`, `sk="HIST"`, a list of the last six 10-second averages plus `hazard_open` and `recovered_since`).

**Interfaces:**
- Produces: `segment_of(km: float) -> int` (500 m segments, `int(km // 0.5)`); `aggregate(state: dict, positions: list[CarPosition]) -> dict` (sums and counts per `"<dir>#<seg>"`, skipping `car_id == "driver"`); `evaluate(window_avgs: dict[str, float], history: dict[str, SegHistory], now: float) -> tuple[list[Hazard], dict[str, SegHistory]]`.
- `@dataclass Hazard(hazard_id: str, kind: Literal["open", "clear"], dir: str, seg: int, km: float, speed_kmh: float, visibility_m: int, ts: float)`; `hazard_id = f"{dir}-{seg}"`.
- On the final invocation of each window, the Lambda reads history for the segments it saw, calls `evaluate`, writes history back, and puts each `Hazard` on `HazardStream` as JSON.

- [ ] **Failing tests** (`test_detect.py`):
  - `test_flags_sudden_drop`: history averages of 85 km/h for six windows, current 20 km/h gives one `open` hazard for that segment
  - `test_ignores_slow_but_steady`: history at 25 km/h, current 20 km/h gives no hazard (not a 40% drop)
  - `test_ignores_moderate_drop`: history 85, current 45 gives no hazard (not under 30)
  - `test_no_duplicate_open`: a segment already open that stays at 15 km/h emits nothing new
  - `test_detector_clears_after_recovery`: an open segment above 50 km/h for three windows (30 s) emits one `clear`
  - `test_driver_excluded`: positions with `car_id == "driver"` don't change the aggregate
  - `test_end_to_end_with_simulator`: run `Scenario.default()` for 300 steps, feed 10-step chunks through `aggregate` and `evaluate`, and expect an `open` hazard on `dir="N"` within 20 s of the brake at 180 s, at a segment between km 126.5 and km 129.5
- [ ] **Implement, run, deploy:**

```bash
pytest backend/tests/test_detect.py -v && bash scripts/deploy.sh
```

- [ ] **Commit:** `feat: tumbling-window slowdown detector on Lambda`

### Task 6: Hazard Lambda (geofence + map push)

**Files:** create `backend/fcs/zones.py`, `backend/functions/hazard/app.py`, `backend/tests/test_zones.py`; add `GeofenceCollection` (`AWS::Location::GeofenceCollection`, `fcs-zones`) and `HazardFunction` (Kinesis source on `HazardStream`) to the template.

**Interfaces:**
- Produces: `zone_polygon(road: Road, km_stop: float, dir: str, length_km: float = 1.5, half_width_m: float = 9) -> list[list[float]]`, a closed ring of `[lng, lat]` covering the carriageway `dir` from `length_km` upstream of the stop (upstream means higher km for `N`, lower km for `S`) to 200 m past it, counter-clockwise as Location requires.
- The Lambda on `open`: `batch_put_geofence` with `GeofenceId = hazard_id`, the polygon, and `GeofenceProperties={"dir": dir, "km": f"{km:.1f}", "vis": str(visibility_m)}`; writes `pk="ZONE", sk=hazard_id` with `expires_at = now + 900`; publishes `{"type": "zone_open", ...polygon...}` to `/fcs/hazards` and a pipeline ping. On `clear`: `batch_delete_geofence`, deletes the item, publishes `zone_clear`.

- [ ] **Failing tests:**
  - `test_polygon_is_closed_ccw`: first point equals last; signed area is positive
  - `test_polygon_is_upstream_for_north`: for `dir="N"`, the polygon's centroid is at a higher km than `km_stop`
  - `test_polygon_stays_on_own_carriageway`: every vertex is closer to the `N` carriageway line than to the `S` line
  - `test_properties_fit_limits`: at most 3 keys and every value at most 40 characters
- [ ] **Implement and deploy.** Add the zone layer to the web map: a red fill at 25% with a 2 px edge that pulses, and a toast in the hazard feed.

```bash
bash scripts/deploy.sh
# start the scenario locally against the real stream, then watch:
aws location list-geofences --collection-name fcs-zones --region ap-south-1 --query 'Entries[].GeofenceId'
```

Expected: about 20 s after minute 3, the list shows one `N-25x` zone, and the map shows a red zone behind the stopped truck. About a minute after the truck moves off, the list is empty and the zone fades.
- [ ] **Commit:** `feat: danger zones as Amazon Location geofences`

### Thursday close-out

- [ ] **`scripts/stop_all.sh`:** sets the scenario item to `STOPPED`, disables the detector event source mapping, and (if it exists) stops the Flink app. Kinesis keeps running at about $0.72 a day for both streams, which is cheaper than redeploying.
- [ ] Push. Update the README status line to "Phase 2 done". Run `bash scripts/stop_all.sh`.

---

## Phase 3: Driver warning (Saturday morning)

### Task 7: Safe speed and advisory logic

**Files:** create `backend/fcs/safe_speed.py`, `backend/fcs/advisory.py`, `backend/tests/test_safe_speed.py`, `backend/tests/test_advisory.py`.

**Interfaces (produces):**
- `stopping_speed_kmh(visibility_m: float, reaction_s: float = 1.5, mu: float = 0.4) -> float`
- `advised_speed_kmh(visibility_m: float, zone_speed_kmh: float) -> int`: the lower of the two, rounded down to a multiple of 5, at least 20
- `pick_forecast(events: list[dict], driver_dir: str) -> dict | None`: keeps `ENTER` events (and `IDLE` events where `IsDeviceInGeofence` is true) whose `GeofenceProperties["dir"] == driver_dir`, and returns the one with the smallest `NearestDistance`
- `@dataclass Advisory(zone_id: str, distance_m: int, eta_s: int, advised_kmh: int, current_kmh: int, lang: str, text: str, inside: bool)`
- `advisory_text(distance_m: int, advised_kmh: int, lang: str) -> str`. Distances round to the nearest 100 m. English: `"Fog crash ahead in 900 metres. Slow to 40."`; Hindi: `"आगे 900 मीटर पर कोहरे में हादसा। रफ़्तार 40 करें।"`
- `should_speak(last_spoken_at: float | None, zone_id: str, last_zone_id: str | None, current_kmh: float, advised_kmh: int, now: float) -> bool`: true for a new zone; true again only if 10 s have passed and the driver is still more than 5 km/h over

- [ ] **Failing tests:**
  - `test_stopping_speed_matches_doc`: 30 m gives 38 ± 1, 50 m gives 53 ± 1, 100 m gives 82 ± 1
  - `test_advised_is_floor_and_min`: `stopping_speed_kmh(40)` is about 46, so `advised_speed_kmh(40, 70) == 45`; `advised_speed_kmh(40, 12) == 20`
  - `test_forecast_filters_other_direction`: a `S` driver with an `N` `ENTER` event at 0.4 km and an `S` one at 1.2 km gets the `S` one
  - `test_text_english` and `test_text_hindi`: exact strings above for 900 m and 40
  - `test_repeat_only_if_still_fast`: same zone, 11 s later, 70 km/h vs 40 advised gives true; 42 km/h gives false; 5 s later gives false
- [ ] **Implement, PASS, commit:** `feat: safe-speed and advisory rules`

### Task 8: Driver Lambda, Polly and the driver screen

**Files:** create `backend/functions/driver/app.py`; add `DriverFunction` to the template with a Kinesis source on `CarStream` and `FilterCriteria: {Filters: [{Pattern: '{"data": {"car_id": ["driver"]}}'}]}`, `BatchSize: 10`; IAM for `geo:ForecastGeofenceEvents` on the collection, `polly:SynthesizeSpeech`, S3 put/get on the audio bucket. Create `web/src/app/Drive.tsx`, `web/src/ui/SpeedDial.tsx`.

**Lambda flow (every 2 s of driver data):** take the latest driver position, call `forecast_geofence_events(CollectionName="fcs-zones", DeviceState={"Position": [lng, lat], "Speed": speed}, TimeHorizonMinutes=3, DistanceUnit="Kilometers", SpeedUnit="KilometersPerHour")`, run `pick_forecast`, read the zone's `vis` property and traffic speed, build the `Advisory`, decide `should_speak` (last-spoken state in `fcs-state`, `pk="DRIVER"`), and if speaking, get audio: key `audio/<sha1(lang+text)>.mp3` in the bucket; on a miss, `synthesize_speech(Engine="neural", VoiceId="Kajal", LanguageCode="en-IN" | "hi-IN", OutputFormat="mp3", Text=text)` and store it. Publish to `/fcs/driver` `{type: "advisory", ...advisory, audio_url: <presigned GET, 600 s>}`, and write the advised speed to `pk="DRIVER", sk="ADVISORY"` so the simulator's driver car slows (the simulator reads it each tick and calls `set_driver_advisory`). With no forecast, publish `{type: "clear"}` and clear the advisory.

**Driver screen (`/drive`):** a full-screen phone layout. Before anything else, a large "Start drive" button that plays a 200 ms silent clip to unlock audio and requests a wake lock (`navigator.wakeLock.request("screen")`). Then: the current speed small at top; the advised speed as a huge numeral inside a ring that drains as the countdown to the zone runs out; distance in metres under it; the language switch (EN / हिं) at the bottom; vibration (`navigator.vibrate([200, 100, 200])`) on each new warning where supported. Calm state is dark and quiet; warning state floods the background with amber, then red inside the zone.

- [ ] **Checks**

```bash
bash scripts/deploy.sh && bash scripts/deploy_web.sh
# open https://main.<appId>.amplifyapp.com/drive on a phone, tap Start drive, start the scenario from the laptop
aws logs tail /aws/lambda/fcs-driver --since 10m --region ap-south-1 | grep -E "advisory|ENTER" | tail
```

Expected: about 3 to 4 minutes in, the phone speaks the English line (then Hindi if selected), the ring counts down, the driver car on the control map slows to the advised speed and stops short of the jam. The second run reuses the cached mp3 (log shows `audio cache hit`).
- [ ] **Commit:** `feat: spoken driver warnings with ForecastGeofenceEvents and Polly`

---

## Phase 4: Premium UI and the AWS pipeline view (Saturday afternoon)

Invoke `premium-design-thinking` (or `frontend-design`) before starting. The look must not read as a template.

### Design direction: "Night expressway control room"

- **Mood:** a highway control room at 2 AM in winter fog. Dark, quiet, precise; colour appears only when something is wrong.
- **Colour tokens** (`web/src/styles/tokens.css`, used through Tailwind theme variables):
  - `--ink #090C10` (page), `--asphalt #11151B` (panels), `--line #1E252E` (hairlines), `--text #E6EBF0`, `--muted #7D8895`
  - `--sodium #F2A33A`: the accent, taken from sodium-vapour highway lamps; warnings and the primary button
  - `--hazard #FF4A3D`: danger zones and the stop
  - `--clear #39D39B`: free-flowing traffic and "all clear"
  - `--fog rgba(200, 210, 220, 0.10)`: the fog layer
  - Speed ramp for cars: 90+ km/h `--clear`, 50 `--sodium`, under 25 `--hazard`, interpolated
  - No purple, no blue-to-pink gradients, no glassmorphism cards stacked on gradients
- **Type:** Geist Variable for UI, Geist Mono Variable with tabular numbers for every number (speeds, km, timers). The driver screen's advised speed is 160 to 200 px, weight 600, tracking −4%.
- **Layout (control room, `/`):** the map fills the screen. A slim top bar: wordmark "Fog Crash Shield", a live dot, the simulated clock. Left rail (320 px): Scenario panel (Start, Pause, Reset, a fog-stretch range slider in km, a visibility slider 20 to 200 m). Right rail: Hazard feed (newest first, each with km, direction, speed drop, time) and the driver card (advised speed, distance). Bottom: the AWS pipeline strip. Rails collapse into bottom sheets on phones.
- **Motion** (Motion library, springs `stiffness 260, damping 30`; nothing over 400 ms except the fog):
  - Fog: a full-map canvas of slow drifting value noise (two layers at different speeds), its opacity mapped from the fog stretch's visibility, masked to the fog km range. It should feel like real fog rolling over the road.
  - Cars glide (interpolated), never jump.
  - A new zone draws in along the road from the stop backwards over 600 ms, then pulses its edge every 2 s.
  - Hazard feed items slide in from the right with a hairline sodium flash.
  - Driver screen: the numeral counts to the new value; the ring drains linearly with ETA; the background cross-fades ink to sodium to hazard.
  - Respect `prefers-reduced-motion` (fog becomes a static tint, no pulses).
- **AWS pipeline strip** (`PipelineStrip.tsx`): seven small nodes in a row: Simulator → Kinesis → Lambda detector (or Flink) → Kinesis hazards → Location geofence → Location forecast + Polly → AppSync Events → You. Each lights up for 300 ms when a `/fcs/pipeline` ping for that stage arrives and shows a running count. This is how the video shows AWS working without cutting to the console.
- **Accessibility:** contrast at least 4.5:1 for text, every control reachable by keyboard, `aria-live="assertive"` region for warnings so screen readers read them.

### Task 9: Control Lambda and scenario panel

**Files:** create `backend/functions/control/app.py`, `backend/tests/test_control.py`, `web/src/ui/ScenarioPanel.tsx`, `web/src/ui/HazardFeed.tsx`, `web/src/ui/PipelineStrip.tsx`, `web/src/map/layers/fog.ts`. Add `ControlFunction` with a Function URL (`AuthType: NONE`, CORS for the Amplify domain and localhost) and an env var `DEMO_TOKEN` from a `NoEcho` SAM parameter.

**Interfaces:** `POST /start`, `/pause`, `/resume`, `/reset`, `/fog` (`{km_from, km_to, visibility_m}`), all requiring header `x-demo-token`. `start` uses a DynamoDB conditional write (`status <> RUNNING`) before it invokes the simulator asynchronously. `reset` sets `STOPPED`, deletes every geofence in `fcs-zones`, clears `ZONE` and `SEG#` items and the driver state, and publishes `{type: "reset"}` to `/fcs/hazards`.

- [ ] **Failing tests** (`test_control.py`, boto3 calls stubbed with `botocore.stub.Stubber`):
  - `test_start_is_idempotent`: a second start while `RUNNING` returns 409 and does not invoke the simulator
  - `test_rejects_missing_token`: 401 without the header
  - `test_reset_clears_zones`: reset calls `batch_delete_geofence` with every listed geofence ID
  - `test_fog_validates_range`: `km_from >= km_to` or visibility outside 20 to 1000 returns 400
- [ ] **Implement, deploy, wire the panel** (the token goes in `web/.env.local` as `VITE_DEMO_TOKEN`; it only stops casual misuse of the demo).
- [ ] **Polish pass on both screens** against the design direction above, then a phone check on the deployed URL in portrait.
- [ ] **Commit:** `feat: scenario controls, fog layer and live AWS pipeline strip`

### Task 10 (optional, if time): Simulated "without the app" ghost car

A second car alongside the driver that ignores warnings, shown as a hollow red ring on the map, so the video can show it arriving fast while the driver stops short. Add it in `Scenario` as `car_id="ghost"`, excluded from detection like the driver. Commit: `feat: ghost car for side-by-side demo`.

---

## Phase 5: Stretch goals (Saturday evening, only if Phase 4 is done)

Pick **one**. Stop at 10 PM whatever happens.

### Option A: Managed Flink detector (most impressive for "AWS integration")

- [ ] Create `flink/detector.sql`: a Flink SQL job with a Kinesis source table on `fcs-cars` (JSON, event time from `ts` with a 2 s watermark), a `HOP` window of 60 s sliding every 10 s grouped by `dir` and `FLOOR(km / 0.5)`, joined to a 10 s `TUMBLE` average for the same keys, and the same open rule as `detect.py`; sink to `fcs-hazards` in the same JSON shape as `Hazard` so the hazard Lambda needs no change.
- [ ] Try it in a Managed Flink Studio notebook first (console step: ask the team to click through creating it). When the query works, deploy it as an application from the notebook. Keep parallelism at 1 (2 KPU in total, about $0.22 an hour).
- [ ] Redeploy SAM with `DetectorMode=flink` so the Lambda detector stops. Add Flink start and stop to `stop_all.sh`. Note in the README that the Lambda detector is the fallback.
- [ ] Commit: `feat: Managed Flink SQL detector (optional path)`

### Option B: Location tracker and EventBridge layer

- [ ] Add `AWS::Location::Tracker` `fcs-driver-tracker` linked to `fcs-zones` (`AWS::Location::TrackerConsumer`), have the driver Lambda call `batch_update_device_position` for the driver car only, and add an EventBridge rule on `Location Geofence Event` `ENTER` that invokes the driver Lambda to repeat the warning if the driver is still too fast. Only the driver car uses the tracker, so it stays in the free tier.
- [ ] Commit: `feat: tracker ENTER events via EventBridge`

---

## Phase 6: Ship (Sunday)

### Task 11: Hardening runs (morning)

- [ ] Run the full scenario on the deployed URL five times, phone on `/drive`, laptop on `/`. After each run, note in `docs/PLAN.md` what broke, fix it, and commit each fix separately.
- [ ] Every run must show: zone within 20 s of the stop; spoken warning at least 600 m before the zone; driver stops short; zone clears after recovery; Reset leaves no geofences (`aws location list-geofences ... --query 'length(Entries)'` returns 0).
- [ ] Run all tests: `pytest backend -q && (cd web && npx vitest run)`, all PASS.

### Task 12: README, architecture and writeup

- [ ] **`README.md`** (judges read this first), in this order: one-line pitch; a GIF of the control room; "Watch the demo" (YouTube link); the problem with three figures (fog and mist caused 34,262 road accidents in India in 2022, up from 28,934 in 2021, per PIB 11 Dec 2024; 14,583 deaths in 2022 per MoRTH; the 16 Dec 2025 Yamuna Expressway pile-up near milestone 127); how it works (the Mermaid diagram from `docs/architecture.md`); AWS services table (service, what it does here, why it was chosen); run it yourself (the deploy commands); cost (what we spent, from Cost Explorer); limits and what's next (real phone GPS, expressway operator dashboard, IMD fog data); team CodeVerse; AI tools used; credits and licences (MapLibre BSD-3, OSM if used).
- [ ] **`docs/architecture.md`:** a Mermaid flowchart of the data path, plus one paragraph per service.
- [ ] **`docs/writeup.md`:** 250 to 400 words for the form: the problem, what we built, where AWS fits (name every service and its job), and **AI tools used: Claude Code (Anthropic) for code generation and refactoring, Claude for planning and research**. Add any other tool the team used.
- [ ] Commit: `docs: README, architecture and submission writeup`

### Task 13: Demo video (afternoon, recorded by 5 PM)

Follow `docs/video-script.md` (the 2:45 script from the design doc, copied in during Task 12):

| Time | Shot |
|---|---|
| 0:00 to 0:15 | Headline of the 16 Dec 2025 Yamuna Expressway pile-up, then fog footage (credited stock) |
| 0:15 to 0:30 | The fog crash figures on screen |
| 0:30 to 0:45 | Phone in a car mount showing the driver screen |
| 0:45 to 1:15 | Control room: 50 cars, fog drawn, Start, truck stops at km 127, red spreads back |
| 1:15 to 1:45 | Split screen: zone appears; phone speaks English then Hindi; ring counts down |
| 1:45 to 2:00 | Driver car stops short; ghost car (if built) arrives fast |
| 2:00 to 2:35 | AWS proof: the pipeline strip lighting up, then quick cuts of the AppSync Pub/Sub editor showing live events, Kinesis incoming-records graph, the `fcs-zones` geofence list in the Location console, and Lambda logs |
| 2:35 to 2:45 | Repo URL and team CodeVerse |

Checklist:
- [ ] Every shot recorded separately at 1080p; phone screen captured large; captions burned in (many judges watch muted)
- [ ] Final length under 3:00 (target 2:45)
- [ ] Uploaded to YouTube as **Unlisted**; opened in a private/incognito window while signed out to confirm it plays
- [ ] Link added to the README and writeup
- [ ] The video shows AWS working on screen, not just in narration

### Task 14: Submit (by 9 PM Sunday)

- [ ] Repo is public; README shows the video link; `git log --format='%ad' --date=short | sort -u` shows only 2026-12-17, 2026-12-19 and 2026-12-20
- [ ] Every team member has their AWS Builder Center student verification done
- [ ] Submit the hackathon form: repo URL, YouTube URL, writeup. One submission for the team. (A team member submits; Claude Code doesn't fill in forms.)
- [ ] Screenshot the confirmation
- [ ] Commit: `docs: final submission links`

---

## Cost guardrails

| Item | How it's charged | Estimate, 17 to 20 Dec |
|---|---|---|
| Kinesis, 2 streams × 1 shard | about $0.015 per shard-hour | about $3 |
| Lambda, DynamoDB, S3, Amplify Hosting | free tier or cents | under $1 |
| AppSync Events | free tier 250,000 operations a month | $0 to cents |
| Location maps, geofences, forecasts | free tier (3 months) covers the demo | about $0 |
| Polly neural | free tier 1M characters a month (12 months) | $0 |
| Managed Flink (stretch only) | about $0.22 an hour at 2 KPU | $2 to $6 if run Sat to Sun |

Prices are US East list prices read on 13 Dec 2026; Mumbai can be a little higher.

**Rules:** the $20 budget alarm is on from Phase 0. Run `scripts/stop_all.sh` every night. Never leave the simulator looping. Delete everything after judging with `scripts/teardown.sh`.

**`scripts/stop_all.sh`** (nightly):

```bash
#!/usr/bin/env bash
set -euo pipefail
R=ap-south-1
aws dynamodb put-item --region $R --table-name fcs-state --item '{"pk":{"S":"SCENARIO"},"sk":{"S":"STATE"},"status":{"S":"STOPPED"}}'
UUID=$(aws lambda list-event-source-mappings --region $R --function-name fcs-detector --query 'EventSourceMappings[0].UUID' --output text)
[ "$UUID" != "None" ] && aws lambda update-event-source-mapping --region $R --uuid "$UUID" --no-enabled >/dev/null
aws kinesisanalyticsv2 stop-application --region $R --application-name fcs-flink-detector --force 2>/dev/null || true
echo "Stopped simulator, detector and Flink (if any)."
```

**`scripts/teardown.sh`** (after judging; asks for `yes` before deleting):

```bash
#!/usr/bin/env bash
set -euo pipefail
R=ap-south-1
read -r -p "Delete the whole Fog Crash Shield stack and web app? Type yes: " ok; [ "$ok" = "yes" ] || exit 1
BUCKET=$(aws cloudformation describe-stacks --region $R --stack-name fog-crash-shield --query "Stacks[0].Outputs[?OutputKey=='AudioBucketName'].OutputValue" --output text)
aws s3 rm "s3://$BUCKET" --recursive --region $R
TS=$(aws kinesisanalyticsv2 describe-application --region $R --application-name fcs-flink-detector --query 'ApplicationDetail.CreateTimestamp' --output text 2>/dev/null || true)
[ -n "$TS" ] && aws kinesisanalyticsv2 delete-application --region $R --application-name fcs-flink-detector --create-timestamp "$TS" || true
sam delete --stack-name fog-crash-shield --region $R --no-prompts
[ -f .amplify-app-id ] && aws amplify delete-app --region $R --app-id "$(cat .amplify-app-id)"
echo "Torn down. Check Cost Explorer tomorrow."
```

---

## What to stub or simulate if a service is slow to set up

| If this is slow or fails | Do this instead | Keep in the demo |
|---|---|---|
| Location Routes won't give the expressway line | Trace the line from OpenStreetMap, credit ODbL | Location Maps still draws the map |
| AppSync Events SigV4 publishing fights back | Temporarily add `API_KEY` to `DefaultPublishAuthModes` and publish with `x-api-key` from the Lambdas; switch back Sunday morning if time allows | AppSync Events stays |
| ForecastGeofenceEvents unavailable in Mumbai on the account | Call it in `us-east-1` with a mirror geofence collection, or compute distance and ETA along the road line in `advisory.py` (`(zone_km - driver_km) / speed`) | Geofences still drawn and stored in Location |
| Polly voice Kajal in Hindi fails | Use `en-IN` only, or the browser's `speechSynthesis` as a last resort | Say "Polly" only if Polly is used |
| Amplify manual deploy fails | `sam`-managed S3 bucket + CloudFront, or run locally and record the video from `localhost` (a live link isn't required) | Everything else |
| Tumbling-window state misbehaves | A plain Kinesis-triggered Lambda with `MaximumBatchingWindowInSeconds: 10`, same `evaluate` function | Same detector logic |
| Simulator Lambda timing drifts | Run the simulator from the laptop with `--local --kinesis` while recording | Kinesis onwards is unchanged |
| Behind schedule on Saturday | Drop Phase 5 and Task 10; ship Phases 1 to 4 polished | The core story |

---

## Commit discipline

- First commit is in Phase 0 today. Commit after every task, and after every fix during hardening. Expect 30 to 60 commits.
- Conventional messages: `feat:`, `fix:`, `test:`, `docs:`, `chore:`, `refactor:`.
- Push at the end of every phase at least.
- Never `rebase`, `squash`, `commit --amend` on pushed commits, or `push --force`. The history is evidence.
- No commits dated Friday is fine; the gap is explained by the plan.
- Credit every outside asset (fog footage, fonts, libraries) in the README.

## Self-check before submitting (for Claude Code)

- [ ] Every Global Constraint above is true in the code (grep for the numbers in `config.py`).
- [ ] Every Review Focus item has a passing test.
- [ ] The README's AWS table matches what's actually deployed (`aws cloudformation list-stack-resources --stack-name fog-crash-shield --region ap-south-1`).
- [ ] No secrets in git: `git grep -nE "AKIA|aws_secret|da2-|v1\.public\."` returns nothing.
- [ ] `docs/writeup.md` lists the AI tools used.

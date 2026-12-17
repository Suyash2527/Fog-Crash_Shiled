# Fog Crash Shield

**Real-time fog crash alerts for highways.** A phone web app that warns drivers by voice, with a safe speed and a countdown, before they reach a sudden stop hidden in fog. Shown live on a simulated 50-vehicle Yamuna Expressway scenario running on AWS in `ap-south-1` (Mumbai).

Built during **Winter Hacks 2026** (17 to 20 Dec 2026) by team **CodeVerse**.

> Status: in progress. **Phase 1 (cars on a live map) is built**; the AWS stack is written but not yet deployed. Full plan: [`docs/PLAN.md`](docs/PLAN.md).

![Control room: 50 vehicles on the Yamuna Expressway, the fog stretch from km 120 to 135](docs/img/control-room.png)

## The problem

Every winter, dense fog on north Indian expressways turns one sudden stop into a pile-up: drivers behind cannot see the stopped traffic until they are a few metres from it. Fog Crash Shield spots the slowdown from live traffic, turns it into a danger zone on the carriageway, and tells each approaching driver how fast they can safely go for the visibility they have.

## How it works

```
Simulator (50 cars, 1 Hz) ──► Kinesis fcs-cars ──► Lambda fan-out ──► AppSync Events /fcs/cars ──► Browser map (MapLibre on Amazon Location)
                                   │
                                   └──► (Phase 2) Lambda detector, 10 s tumbling window ──► Kinesis fcs-hazards ──► Location geofence ──► driver warning
```

| AWS service | What it does here | Phase |
|---|---|---|
| Amazon Kinesis Data Streams | `fcs-cars` carries every car position, once a second | 1 |
| AWS Lambda | `fcs-simulator` runs the scenario; `fcs-fanout` pushes the latest positions to the browser | 1 |
| AWS AppSync Events | WebSocket push to the browser on `/fcs/cars` (IAM to publish, API key to subscribe) | 1 |
| Amazon Location Service | Dark Monochrome map tiles (Maps v2); road line from Routes v2 | 1 |
| Amazon DynamoDB | `fcs-state`: scenario run / pause / stop and detector history | 1 |
| Amazon S3 | `fcs-audio-*`: Polly voice clips (7-day lifecycle) | 1 (empty until 3) |
| AWS Amplify Hosting | Hosts the web app | 1 |
| Lambda tumbling windows, Location geofences + `ForecastGeofenceEvents`, Amazon Polly | Detection, danger zones and the spoken warning | 2 and 3 |

## The scenario

- 50 vehicles: 35 on the Agra to Noida carriageway (`N`), 15 on Noida to Agra (`S`). Buses and trucks 60 to 80 km/h, cars 80 to 100 km/h.
- Fog with 40 m visibility from km 120 to km 135.
- At minute 3 a truck brakes hard to a stop at km 127 on the `N` side, blocking the carriageway for 4 minutes. Traffic behind it piles up within a minute.
- The test driver (white ring on the map) starts 5 km behind the truck at 90 km/h. Without a warning it drives straight into the queue; Phase 3 slows it down in time.
- Car following keeps a 2-second gap, brakes up to 6 m/s² and accelerates up to 1.5 m/s². Every number lives in [`backend/fcs/config.py`](backend/fcs/config.py).

## Run it locally (no AWS needed)

Requirements: Python 3.12+, Node 20+.

```bash
# 1. Backend: tests and the simulator
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements-dev.txt
pytest backend/tests -q                                   # 30 tests

# 2. Live local feed: the scenario at 1 Hz as Server-Sent Events
cd backend && python -m functions.simulator.serve --port 8787   # add --speedup 5 to fast-forward

# 3. Web app (second terminal)
cd web && npm install
cp .env.example .env.local                                # sets VITE_LOCAL_FEED
npm run dev                                               # http://localhost:5173
npm test                                                  # Vitest, incl. "reconnects with capped backoff"
```

Without a maps key the map draws on a plain dark canvas; after `deploy.sh` it uses Amazon Location's dark Monochrome style.

Other handy commands (from `backend/`):

```bash
python -m functions.simulator.app --local --seconds 30           # one summary line a second
python -m functions.simulator.app --local --fast --seconds 300   # watch the km 127 stop happen
```

## Deploy to AWS (`ap-south-1`)

Needs the AWS CLI signed in to the event account, and the SAM CLI. Full step-by-step: [`docs/DEPLOY.md`](docs/DEPLOY.md).

```bash
python scripts/build_road.py --out backend/data/yamuna_expressway.geojson   # real road line from Location Routes v2
bash scripts/preflight.sh     # read-only readiness check
bash scripts/deploy.sh        # SAM stack fog-crash-shield, then writes web/.env.local
bash scripts/sim.sh start     # run the scenario on Lambda
cd backend && python -m functions.simulator.app --local --kinesis --seconds 60   # feed the real stream
bash scripts/status.sh        # stack, streams, scenario state, fan-out logs
bash scripts/deploy_web.sh    # Amplify Hosting manual deploy, prints the live URL
```

Every resource is named `fcs-*` and tagged `project=fog-crash-shield`. We deploy only for the Saturday-Sunday demo window and remove everything with `bash scripts/teardown.sh`; see [`docs/COST.md`](docs/COST.md) (expected $1 to $5).

> The road line in the repo is an approximate offline trace (`build_road.py --offline`, about 153 km) so the app runs before any AWS call. Rebuild it from Amazon Location Routes before the demo; the real expressway is about 165 km.

## Repo layout

```
backend/fcs/          shared pure-Python package (config, road maths, models, simulator, AppSync publish)
backend/functions/    thin Lambdas: simulator, fanout (+ a local SSE server for demos)
backend/tests/        pytest
infra/                SAM template and config
scripts/              build_road, deploy, deploy_web, status
web/                  Vite + React + TypeScript + Tailwind 4 + MapLibre GL
docs/PLAN.md          the build plan, phase by phase
```

## Credits

- Map tiles and routing: Amazon Location Service. Map rendering: [MapLibre GL JS](https://maplibre.org/) (BSD-3).
- Realtime client: [AWS Amplify JS](https://github.com/aws-amplify/amplify-js) (Apache-2.0).
- Fonts: [Geist and Geist Mono](https://vercel.com/font) via Fontsource (SIL OFL 1.1).
- UI: React, React Router, Tailwind CSS, Motion (MIT).
- AI coding tools used: Claude Code (Anthropic).

## License

MIT, see [LICENSE](LICENSE).

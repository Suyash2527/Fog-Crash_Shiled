# Fog Crash Shield

**Real-time fog crash alerts for highways.** A phone web app that warns drivers by voice, with a safe speed and a countdown, before they reach a sudden stop hidden in fog. Shown live on a simulated 50-vehicle Yamuna Expressway scenario running on AWS in `ap-south-1` (Mumbai).

Built during **Winter Hacks 2026** (17 to 20 Dec 2026) by team **CodeVerse**.

> **Live on AWS:** https://main.d1cpk0nvl9bfxu.amplifyapp.com (control room), [`/drive`](https://main.d1cpk0nvl9bfxu.amplifyapp.com/drive) (driver phone) and [`/story`](https://main.d1cpk0nvl9bfxu.amplifyapp.com/story) (the story in one scroll). The demo controls need the team's demo token; anyone can watch.
>
> Status (19 Dec 2026): all four phases built, deployed to `ap-south-1` and checked end to end in the browser: live map, slowdown detection, danger zones, spoken driver warnings in English and Hindi, demo controls. Plan: [`docs/PLAN.md`](docs/PLAN.md). Data and sources: [`docs/RESEARCH.md`](docs/RESEARCH.md).

![Control room at the km 127 moment: one danger zone open, seven cars stopped, the test driver being warned 2.1 km out](docs/img/control-room-danger.png)

<p>
  <img src="docs/img/driver-warning.png" alt="Driver phone before the zone: caution, slow to 20, 1.9 km to stopped traffic" width="240">
  &nbsp;
  <img src="docs/img/driver-inside-zone.png" alt="Driver phone inside the zone: the whole screen turns red, danger, stopped traffic around you" width="240">
</p>

## Three screens

| Route | For | What it shows |
|---|---|---|
| `/` | Highway operator | Four decision numbers against their thresholds, the live map, alerts worst first, what the test driver hears, the event log, demo controls and the AWS pipeline lighting up stage by stage. On a phone the alerts come first. |
| `/drive` | The driver, phone on the dashboard | Advised speed next to your own speed, distance to the stop, a chime then the spoken warning (English or Hindi). Calm yellow before the zone; the whole screen turns red inside it. |
| `/story` | Judges and visitors | A scroll story in 3D (Three.js, GSAP, Lenis): fog rolls in, a truck stops at km 127, the system catches it, the driver slows down. "Skip the drive" jumps to the explanation; reduced motion gets a still version. |

Design: "Calm control room" in the road-sign graphite palette (caution yellow for slow, signal red only for danger, always with a word and a shape). Before/after and final screenshots: [`web/screenshots/`](web/screenshots/README.md).

## The problem

In 2025, crashes in fog or mist killed **17,015 people in India**, 45 deaths for every 100 crashes against 37 for crashes overall (MoRTH, *Road Accidents in India 2025*). On 16 December 2025 a fog pile-up at milestone 127 of the Yamuna Expressway killed at least 13 people; the road still has no fog sensors or early warning, only a blanket winter speed cut. Drivers behind a sudden stop cannot see it until they are a few metres away. Fog Crash Shield spots the slowdown from live traffic, turns it into a danger zone on the carriageway, and tells each approaching driver how fast they can safely go for the visibility they have.

## How it works

```
Simulator (50 cars, 1 Hz) ──► Kinesis fcs-cars ─┬─► fcs-fanout ──────────────────────────────► AppSync /fcs/cars ──► control-room map
                                                ├─► fcs-detector (10 s tumbling window) ──► Kinesis fcs-hazards
                                                │        └─► fcs-hazard ──► Location geofence fcs-zones ──► AppSync /fcs/hazards
                                                └─► fcs-driver (driver car only) ──► ForecastGeofenceEvents + Polly ──► AppSync /fcs/driver ──► phone
                                                         └─► DynamoDB DRIVER/ADVISORY ──► the simulated driver slows down
fcs-control (Function URL) ──► start / pause / reset / fog / language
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
| Lambda tumbling windows (`fcs-detector`) | 500 m segments, opens a zone under 30 km/h and 40% below the last minute | 2 |
| Location geofences (`fcs-hazard`) | One carriageway polygon per danger zone | 2 |
| Location `ForecastGeofenceEvents` + Amazon Polly (`fcs-driver`) | Distance to the zone ahead, safe speed for the visibility, voice in English or Hindi (Kajal). If the forecast comes back empty (a zone that has just opened, or a car already inside), the Lambda falls back to the open zones in DynamoDB and measures along the road itself | 3 |
| Lambda Function URL (`fcs-control`) | Demo controls behind a shared token | 4 |

## The scenario

- 50 vehicles: 35 on the Agra to Noida carriageway (`N`), 15 on Noida to Agra (`S`). Buses and trucks 60 to 80 km/h, cars 80 to 100 km/h.
- Fog with 40 m visibility from km 120 to km 135.
- At minute 3 a truck brakes hard to a stop at km 127 on the `N` side, blocking the carriageway for 4 minutes. Traffic behind it piles up within a minute.
- The test driver (white ring on the map) starts 5 km behind the truck at 90 km/h. The first zone opens 10 s after the stop, the driver hears "Fog crash ahead in 2500 metres. Slow to 20." and coasts down to 20 km/h before the zone edge.
- Car following keeps a 2-second gap, brakes up to 6 m/s² and accelerates up to 1.5 m/s². Every number lives in [`backend/fcs/config.py`](backend/fcs/config.py).

## Run it locally (no AWS needed)

Requirements: Python 3.12+, Node 20+.

```bash
# 1. Backend: tests and the simulator
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements-dev.txt
pytest backend/tests -q                                   # 117 tests

# 2. Live local feed: the scenario at 1 Hz as Server-Sent Events
cd backend && python -m functions.simulator.serve --port 8787   # add --speedup 5 to fast-forward

# 3. Web app (second terminal)
cd web && npm install
cp .env.example .env.local                                # sets VITE_LOCAL_FEED
npm run dev                                               # http://localhost:5173
npm test                                                  # Vitest (35 tests)
# open http://localhost:5173 for the control room and http://localhost:5173/drive for the driver
# screen (tap Start drive to allow sound). Locally the whole pipeline runs inside the simulator.
```

### On Windows (PowerShell)

**One command:** install [Git](https://git-scm.com/download/win), clone the repo, and double-click `scripts\windows-setup.cmd` (or run `powershell -ExecutionPolicy Bypass -File scripts\windows-setup.ps1`). It installs Python 3.12 and Node 20 with winget if they are missing, runs the tests, starts the simulator and the web app in two windows, and opens both screens.

By hand: install [Python 3.12](https://www.python.org/downloads/) (tick "Add python.exe to PATH") and [Node 20 LTS](https://nodejs.org), then:

```powershell
git clone -b claude/project-thread-b6lxjl https://github.com/Suyash2527/Fog-Crash_Shiled.git
cd Fog-Crash_Shiled
py -3.12 -m venv .venv
.venv\Scripts\pip install -r backend\requirements-dev.txt
.venv\Scripts\python -m pytest backend\tests -q          # 117 tests

# Window 1: the simulator (leave it running)
cd backend
..\.venv\Scripts\python -m functions.simulator.serve --port 8787 --paused

# Window 2: the web app (leave it running)
cd web
npm install
Copy-Item .env.example .env.local
npm run dev
```

Open http://localhost:5173 (control room, press **Start**) and http://localhost:5173/drive in a second tab for the driver screen (tap **Start drive** to allow sound). If PowerShell blocks `npm`, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

Without a maps key the map draws on a plain dark canvas; after `deploy.sh` it uses Amazon Location's dark Monochrome style.

### The real Lambdas on a local AWS emulator (no AWS account, no Docker)

The simulator above runs the pipeline in one process. To exercise the **actual Lambda code and AWS calls** instead, run them against [Moto](https://github.com/getmoto/moto), a free, open-source (Apache-2.0) AWS emulator. (LocalStack's free Community image was retired in March 2026 and now needs an account token, so it is not used.)

On Windows double-click `scripts\windows-local-aws.cmd` (or `powershell -ExecutionPolicy Bypass -File scripts\windows-setup.ps1 -LocalAws`). By hand:

```bash
pip install -r backend/requirements-local-aws.txt
moto_server -H 127.0.0.1 -p 4566          # window 1: the emulator
cd backend && python -m localaws.stack    # window 2: creates the resources and runs the Lambdas
cd web && npm run dev                     # window 3: same VITE_LOCAL_FEED=http://localhost:8787/events
```

| AWS piece (infra/template.yaml) | Locally |
|---|---|
| DynamoDB `fcs-state`, Kinesis `fcs-cars` + `fcs-hazards`, S3 audio bucket, Polly, AppSync Events API + `fcs` namespace | Moto on port 4566 (created by `localaws.stack` on start) |
| Lambda event source mappings (batching, detector 10 s tumbling window, driver `car_id` filter), async invoke of the simulator | `backend/localaws/stack.py` polls the streams and calls the real handlers in `functions/` |
| AppSync Events publish + browser subscription | `fcs.appsync.publish` posts (SigV4-signed as on AWS) to `EVENTS_HTTP_URL=http://127.0.0.1:8787/event`; browsers get it as Server-Sent Events on `/events` |
| Control Lambda Function URL | `POST /start /pause /resume /reset /fog /lang` on port 8787, invoked as a Function URL event with the demo token |
| Amazon Location geofences + `ForecastGeofenceEvents` | `fcs.local_location.LocalGeofences` (no open-source emulator has Location yet) |

Polly audio from the emulator is not real speech, so the driver screen falls back to the browser's own voice; the speed control is fixed at 1x because the simulator Lambda runs in real time.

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

Every resource is named `fcs-*` and tagged `project=fog-crash-shield`. The stack stays up for the judging window (about $1 a day, mostly the two provisioned Kinesis shards, which bill whether or not the scenario runs; `bash scripts/sim.sh stop` stops the Lambda and Polly calls when nobody is watching) and is removed after judging with `bash scripts/teardown.sh`; see [`docs/COST.md`](docs/COST.md).

On Windows the same scripts run from Git Bash: `scripts/win-env.sh` adds small shims for `sam`, `python3.12`, `jq` and `zip` (see [`docs/DEPLOY.md`](docs/DEPLOY.md)).

> The road line in the repo is an approximate offline trace (`build_road.py --offline`, about 153 km) so the app runs before any AWS call. Rebuild it from Amazon Location Routes before the demo; the real expressway is about 165 km.

### Scaling and the automatic shutdown

- **Scale out:** each Kinesis shard takes 1,000 records a second, about 1,000 cars reporting once a second. Deploy with `--parameter-overrides ShardCount=N` (or switch the streams to on-demand) for a real highway network; Lambda, DynamoDB on-demand and AppSync Events scale on their own.
- **Nothing is lost:** a Kinesis batch that still fails after its retries is parked in the `fcs-failed-events` SQS queue instead of being dropped.
- **Alarms:** `fcs-car-stream-lag`, `fcs-car-stream-throttled`, `fcs-failed-events` and `fcs-lambda-errors` in CloudWatch say when to add shards or look at logs. `bash scripts/status.sh` prints them.
- **Locked down:** the control URL only answers the Amplify site (and localhost), and still needs the demo token.
- **Self-shutdown:** on `ShutdownAt` (default 24 Dec 2026, 11 PM IST) EventBridge Scheduler runs `fcs-shutdown`, which deletes the Amplify app and the Kinesis streams, empties the audio bucket and deletes the whole stack, so spending stops on its own. `bash scripts/shutdown_check.sh` checks it without deleting anything. Afterwards `bash scripts/teardown.sh` removes the one leftover (a free IAM role).

## Repo layout

```
backend/fcs/          shared pure-Python package (config, road maths, models, simulator, AppSync publish)
backend/functions/    thin Lambdas: simulator, fanout, detector, hazard, driver, control (+ a local SSE server)
backend/localaws/     runs those Lambdas against the Moto AWS emulator (event wiring, AppSync Events and Location stand-ins)
backend/tests/        pytest
infra/                SAM template and config
scripts/              build_road, deploy, deploy_web, status
web/                  Vite + React + TypeScript + Tailwind 4 + MapLibre GL + Three.js
web/screenshots/      before/after and final screenshots, Lighthouse reports
docs/PLAN.md          the build plan, phase by phase
docs/RESEARCH.md      crash data, thresholds and their sources
```

## Credits

- Map tiles and routing: Amazon Location Service. Map rendering: [MapLibre GL JS](https://maplibre.org/) (BSD-3).
- Realtime client: [AWS Amplify JS](https://github.com/aws-amplify/amplify-js) (Apache-2.0).
- Fonts: [Overpass](https://overpassfont.org/), [IBM Plex Sans, Mono and Sans Devanagari](https://www.ibm.com/plex/) via Fontsource (SIL OFL 1.1).
- Story: [Three.js](https://threejs.org/) (MIT), [GSAP](https://gsap.com/) (standard no-charge license), [Lenis](https://lenis.darkroom.engineering/) (MIT).
- UI: React, React Router, Tailwind CSS, Motion (MIT).
- AI coding tools used: Claude Code (Anthropic) and Codex (OpenAI) for the UI revamp pass.

## License

MIT, see [LICENSE](LICENSE).

## Photo credits

The `/story` page hotlinks photographs from [Unsplash](https://unsplash.com/?utm_source=fog_crash_shield&utm_medium=referral), as the Unsplash API guidelines ask, and credits each one on the page: Sergei Gussev (foggy highway, hero), paws and prints (truck headlights at night) and Daniil Onischenko (street lights in fog). The 3D car, truck, road and gantry are our own Blender models (`scripts/blender/`).

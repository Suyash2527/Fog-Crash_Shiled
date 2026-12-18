# Roadmap: what to ship, what wins, what comes next

Team CodeVerse, Winter Hacks 2026. Written Fri 18 Dec, 10 AM IST, from `docs/PLAN.md`, `docs/RESEARCH.md`, `docs/UX-REVIEW.md` and the code on the default branch plus PR #2. Submission closes Sun 20 Dec midnight IST; we aim for 9 PM.

**Judging (from the rules):** idea and impact, AWS integration, design and usability, execution, demo video. Judges see only the repo, the video (3 min or less) and the writeup. There is no live demo, so anything not in the video or the README does not exist for them.

---

## 1. Where we are

| Area | State |
|---|---|
| Core logic | Done and tested: simulator, 10 s slowdown detection, danger zones, opposite-carriageway filter, safe speed, voice advice in English and Hindi, demo controls (102 pytest + 19 Vitest on the default branch) |
| Web | `/story` landing with the Blender 3D run, control room, driver screen. Control room redesign and real OSM road in PR #2 (open) |
| AWS | SAM template has all 6 Lambdas, 2 Kinesis streams, AppSync Events, Location geofences and API key, DynamoDB, S3. **Nothing deployed yet**; first deploy planned for Sat 19 Dec |
| Submission | Missing: `docs/writeup.md`, `docs/video-script.md`, `docs/architecture.md`, the video itself. README status still says "tested locally" |

**The biggest risk is not the UI. It is that the rules say the video must show AWS working, and AWS has never run.** Everything in section 2 is ordered around that.

---

## 2. The MVP (must ship, in this order)

The MVP is one story told end to end on real AWS: *a truck stops in 40 m fog at km 127, AWS spots it within 10 s, a red zone appears on that carriageway only, and a driver 2.5 km behind hears "Fog crash ahead in 2500 metres. Slow to 20" in English or Hindi and slows in time.*

| # | Task | Why it matters for judging | Effort | When |
|---|---|---|---|---|
| M1 | Merge PR #2 (control room redesign, real road) | Design score; one branch to deploy from | 15 min | Fri |
| M2 | Fix AWS credentials, run `scripts/smoke.sh` in ap-south-1 (Location forecast, Routes, Polly Kajal, AppSync Events) | Finds a region gap a day early instead of on deploy day | 1 h | Fri evening or Sat 9 AM |
| M3 | `scripts/deploy.sh` + `deploy_web.sh`, then 5 clean scenario runs on AWS | **Required by the rules**; AWS integration score | 3-4 h incl. fixes | Sat morning |
| M4 | Show AWS on screen: the pipeline strip lights up from real events, and one shot of the CloudWatch log / Kinesis metrics / Location geofence appearing in the console | Proves "AWS working" beyond doubt | 1 h | Sat |
| M5 | Measured latency on screen: "stop to zone 10 s, zone to phone N s", taken from event timestamps on AWS | Turns a claim into a number judges remember | 1.5 h | Sat |
| M6 | `docs/architecture.md` (Mermaid diagram, one line per service) and README status + real AWS screenshots | AWS integration and execution scores | 1.5 h | Sat |
| M7 | `docs/video-script.md`, record and edit the 3-min video (see section 5) | 1 of 5 criteria, and the only demo judges see | 4 h | Sat night / Sun |
| M8 | `docs/writeup.md`: problem, build, where AWS fits, every AI tool used | Required; disqualifying if AI tools are left out | 1.5 h | Sun |
| M9 | Self-check from PLAN.md (secrets grep, README table matches the stack), submit, `teardown.sh` | Avoids disqualification and cost | 1 h | Sun by 9 PM |

**Total about 15 h.** If Saturday slips, cut from section 3, never from M3, M4, M7 or M8.

---

## 3. Improvements that win (precision and polish)

Ranked by score gained per hour. The UI items are being done in the separate UI thread; they are listed so the plan is complete.

### Precision (makes the alerts more correct and the numbers defensible)

| # | Improvement | What changes | Effort |
|---|---|---|---|
| P1 | **Minimum vehicles per segment** | Today one slow bus alone in a 500 m segment can open a zone. Require at least 2 vehicles (config `MIN_VEHICLES`), or 1 vehicle at 0 km/h for two windows. Add a test for the lone-slow-bus case | 1 h |
| P2 | **Zone follows the queue tail** | The zone is a fixed 1.5 km upstream of the stop. Extend it to the last stopped or slow vehicle plus a 300 m buffer, so "crash ahead in N metres" is the distance to the back of the queue, which is what the driver will actually hit | 2 h |
| P3 | **Evaluation table** (`scripts/evaluate.py`) | Run 20 seeds and report: detection latency, warning distance, false alarms, missed stops, how often the driver stops in time with and without the system. Put the table in the README and one line in the video ("20 of 20 runs, driver stopped with N m to spare; without warning, N of 20 crashed") | 2-3 h |
| P4 | **With vs without comparison** | Run the same seed with warnings off: the driver hits the queue. Show both side by side in the video. This is the single strongest impact shot | 1.5 h (on top of P3) |
| P5 | **Safe speed setting** | Decide the open choice: keep t = 1.5 s, μ = 0.40 (alert driver) or IRC design values t = 2.5 s, μ = 0.35. Recommendation: switch to IRC values; it is the defensible, cited standard and the demo still says "Slow to 20" | 15 min |
| P6 | **Visibility per zone, not per scenario** | Advised speed uses the visibility reported at the zone, and the driver screen says the visibility it used ("40 m visibility") so the speed is explained | 1 h |
| P7 | **Countdown in seconds, not just metres** | "Stopped traffic in 2.5 km, about 1 min 40 s at your speed" reads faster at a glance | 45 min |

### Design and usability (UI thread)

- Driver screen readable in 1 second: advised speed huge, distance second, everything else hidden while driving. Already mostly there after PR #2.
- Control room: alert rail, thresholds on every number, legend (done in PR #2). Add the latency number from M5 to the status band.
- Accessibility pass: colour plus word plus shape on every alarm, reduced motion, 4.5:1 contrast. Lighthouse 90+ on `/drive`.
- Story page: keep it short; judges skim. The *Skip the drive* link (PR #2) matters.

### Execution signals judges notice

- README top section: one GIF of the zone appearing and the driver slowing, then the AWS table, then "run it locally in 2 commands".
- Test count and a CI badge (GitHub Actions running pytest + Vitest on every push): 45 min.
- Commit history stays honest: many small commits dated 17 to 20 Dec. Never rebase or squash.

---

## 4. Add-on features (after the MVP, best first)

Only start these once M1 to M7 are done. Each is self-contained.

| # | Add-on | Pitch to judges | AWS it adds | Effort | Risk |
|---|---|---|---|---|---|
| A1 | **Highway sign mode** (variable message sign view) | The same alert on a gantry sign 2 km upstream, for drivers without the app: "FOG CRASH 2 KM / 20". Shows a path to deployment without phones | none new | 2 h | Low |
| A2 | **Automatic incident notice to the authority** | When a zone opens, SNS sends an SMS/email to the highway control room and nearest ambulance with km, direction and a map link | Amazon SNS | 2 h | Low (SMS in India needs sender registration; use email in the demo) |
| A3 | **Real fog data** | Pull current visibility for the Yamuna Expressway from a weather API on a schedule, so fog zones on the map come from data, not a slider | EventBridge Scheduler + Lambda | 3 h | Medium (API access) |
| A4 | **Managed Flink detector** (the PLAN stretch goal) | Same rule as a streaming SQL job; shows we can scale past one Lambda | Managed Service for Apache Flink | 5-6 h | High, and about $0.11/h per KPU; only if everything else is done |
| A5 | **Location tracker + EventBridge** (the other PLAN stretch goal) | The driver's phone GPS goes into an Amazon Location tracker; geofence ENTER events arrive via EventBridge | Location trackers, EventBridge | 4 h | Medium |
| A6 | **Real phone GPS for the driver** | Use the phone's own location instead of the simulated driver, so a judge could try it on any road (zones still simulated) | none new | 3 h | Medium (permissions, HTTPS) |
| A7 | **More languages** | Polly voices for Punjabi/Marathi/Tamil where available; text for the rest | Polly | 1 h per language | Low |
| A8 | **Post-incident replay** | Scrub through a past run: when the stop happened, when each driver was warned, who slowed. Useful for authorities | DynamoDB/S3 | 4 h | Low |
| A9 | **AI incident summary** | One paragraph per zone for the control room ("Truck stopped at km 127 N, queue 600 m, 12 vehicles warned, cleared after 4 min") | Amazon Bedrock | 2 h | Low, small cost |

**Recommended picks if there is time on Saturday evening:** A1 and A2 (4 h together, low risk, both make the "real-world rollout" story concrete). Skip A4 unless the rest is finished; its cost and setup time do not pay off in a 3-minute video.

### Beyond the hackathon (for the "impact" slide)

- Data sources for a real rollout: FASTag gantry timestamps, NHAI ATMS cameras, fleet GPS (trucks and buses), navigation app speed data.
- Delivery: in-car via navigation apps and FM/RDS, roadside VMS gantries, SMS to registered fleet drivers.
- Partners: NHAI / YEIDA (the expressway operator), state traffic police, fleet operators.

---

## 5. The 3-minute video (draft outline)

| Time | Shot | Line |
|---|---|---|
| 0:00-0:20 | News footage still of the km 127 pile-up (credited), MoRTH numbers | "In 2025 fog crashes killed 17,015 people in India. Last December, 13 died at km 127 of this road." |
| 0:20-0:40 | `/story` hero, fog closing in | "Drivers can't see a stop until it's metres away. A blanket speed cut doesn't tell you traffic ahead has stopped." |
| 0:40-1:40 | Control room on AWS: Start, truck stops, zone appears in 10 s on one carriageway only, pipeline strip lighting up; phone beside it speaks the warning in English, then Hindi | "AWS spots the stop within 10 seconds and warns only the drivers heading into it." |
| 1:40-2:10 | With vs without (P4): same run, warnings off, the driver hits the queue | "Same fog, same truck. Without a warning, the driver doesn't stop in time." |
| 2:10-2:40 | Architecture diagram, AWS console shots (Kinesis, Lambda logs, geofence) | One sentence per service |
| 2:40-3:00 | Evaluation number, team name, repo link | "20 of 20 runs, every driver stopped in time. Fog Crash Shield, by CodeVerse." |

---

## 6. Decisions needed from the team

1. **Safe-speed values** (P5): stay at 1.5 s / 0.40 or switch to IRC 2.5 s / 0.35. Recommended: IRC.
2. **AWS credentials**: the AWS connector's credentials were invalid on 17 Dec. Someone needs to fix them before Saturday's deploy.
3. **Add-ons**: pick at most two from section 4 for Saturday evening. Recommended: A1 and A2.

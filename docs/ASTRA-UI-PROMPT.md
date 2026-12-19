# Prompt for GPT-6.3 Astra: revamp the Fog Crash Shield UI

Paste everything below the line into Astra (Codex or ChatGPT with the repo attached). It is written so Astra changes the look and feel only and keeps the live AWS wiring working.

---

## Role and goal

You are a senior product designer and front-end engineer. Revamp the UI of **Fog Crash Shield**, a real-time fog crash alert system for Indian expressways (demo road: the Yamuna Expressway, Greater Noida to Agra, 165 km). It is a hackathon entry (Winter Hacks, 17 to 20 Dec 2026, team CodeVerse). Judges see it on a projector and a phone for about three minutes. Make it look like a serious, calm, government-grade traffic control product that a highway authority would actually buy. It should not look like a generic AI-made dashboard.

Work in `web/` only. Do not touch `backend/`, `infra/` or `scripts/`.

## What the product does (so the UI tells this story)

1. 50 simulated cars drive the expressway in fog and stream positions to AWS (Kinesis).
2. A detector Lambda spots a stopped vehicle or a sudden slowdown (for example a truck stopped at **km 127** in dense fog, visibility under 50 m) and opens a **danger zone** (Amazon Location geofence).
3. Amazon Location's ForecastGeofenceEvents predicts which cars will enter the zone in the next few minutes.
4. Those drivers get a **voice alert** in Hindi or English (Amazon Polly neural voice Kajal) plus an advised speed, seconds before they reach the stopped truck.
5. Everything reaches the browser live through **AWS AppSync Events** (WebSocket).

## The three screens (routes in `web/src/App.tsx`)

| Route | File | Who uses it | Must show |
|---|---|---|---|
| `/` | `src/app/ControlRoom.tsx` | Highway control room operator | Live map with moving cars, danger zones, 4 decision numbers, alert rail (worst first), what the test driver hears, timestamped event log, demo controls, AWS pipeline stage lights |
| `/drive` | `src/drive/DriveScreen.tsx` | Driver in a car (phone on the dashboard) | Connected/not connected state, own speed next to advised speed, distance to hazard, big warning in Hindi or English, language buttons |
| `/story` | `src/story/StoryPage.tsx` | Judges and the public | Scroll story of the problem (fog crashes, pile-ups), how the system works, the impact; 3D road scene and photos |

## Hard rules: do not break these

- **Keep all data and logic files unchanged**: `src/realtime/*` (feed, events, control), `src/map/layers/*`, `src/map/road.ts`, `src/ui/stats.ts`, `src/drive/voice.ts`. Only change JSX structure, CSS, motion and presentational components.
- Keep every existing prop, callback and the `MapApi` usage in `ControlRoom.tsx` (`push`, `setFog`, `zone`, follow-driver, whole-road). The map is MapLibre with an Amazon Location style. Do not swap the map library.
- Keep the header connection states and their wording: **Live**, **Reconnecting**, **Waiting for feed**, followed by the source (**AWS**, **Local simulator**, **Local AWS emulator** or **No feed**). The demo shows "Live · AWS" to prove it runs on real AWS.
- Keep the demo control token flow and the control buttons (start, pause, resume, reset, fog, speed, language).
- `npm run build`, `npm test` (vitest) and `npm run lint` must pass. Update a test only if it checks markup you changed on purpose, and never weaken what it checks.
- No new runtime dependencies unless they are small and clearly needed. Already installed: React 19, react-router 7, Tailwind 4, motion, gsap, lenis, three, maplibre-gl, IBM Plex fonts and Overpass.
- Do not add any network calls, analytics, CDN fonts or external images. Everything ships inside the Amplify zip.
- Respect `prefers-reduced-motion` everywhere. `MotionConfig reducedMotion="user"` is already set.

## Design direction

- **Mood:** "Control room, 2 AM, km 127." Dark, quiet, precise. Fog is the hero element, done with soft volumetric layers, never cartoon clouds.
- **Palette:** road-sign graphite. Keep the tokens in `src/styles/tokens.css` as the base (ink `#121314`, asphalt `#1A1C1E`, line `#2A2D30`, text `#F4F4F2`, muted `#9A9C9E`, sodium yellow `#FFD23F` for caution or slow, hazard red `#FF3B30` for stopped or danger only, clear green `#34C77B` for flowing). You may add one cool fog-grey and one deeper navy-graphite for depth.
- **Never use purple, pink, violet or neon gradients.** No glassmorphism soup, no rainbow gradients, no emoji icons.
- **Type:** Overpass for display (it is the highway-sign typeface feel), IBM Plex Sans for UI, IBM Plex Mono for numbers, km markers and timestamps, IBM Plex Sans Devanagari for Hindi. Use tabular numerals for every live number.
- **Colour means something:** red only for danger, always paired with a word ("DANGER", "STOPPED") and a shape, so colour-blind users still read it.
- **Motion:** purposeful and slow. Numbers count up, a new alert slides in with at most two slow pulses (under 2 Hz), cars glide. Scroll-linked 3D and parallax are welcome on `/story` only. Keep the control room calm.
- **Icons:** one consistent line icon set drawn as inline SVG (road sign style), 1.5 px stroke.

## Screen by screen

### Control room (`/`), the main demo screen, projector at 1920×1080 and laptop at 1366×768

- Fixed zones that never overlap: **header** (product mark, live status pill, scenario clock, nav), **status band** of 4 KPI tiles, **map** (largest area), **right alert rail**, **bottom bar** with demo controls and the AWS pipeline.
- KPI tiles: Danger zones (count, word and icon), Visibility (metres, with a bar and the 50 m dense-fog mark), Cars stopped (with queue position in km), Mean speed to Noida (with a 2-minute sparkline against the 30 km/h danger line). Each number sits against its threshold, never bare.
- Map: neutral dark basemap, the expressway drawn as a clear ribbon with km ticks every 10 km, cars as small direction-aware markers (green flowing, yellow slow, red stopped), the danger zone as a red hatched polygon with a label chip "DANGER · km 127 · stopped truck · vis 40 m". Fog density as a soft overlay. Small legend in a corner. Only two map buttons: *Whole road* and *Follow test driver*.
- Alert rail: at most 5 alerts, worst first. Each card has severity word, stretch (km range), speed, visibility, time and a *Show on map* action. Under it, the **driver voice card** (quote of what the driver hears, advised vs actual speed, distance, km), then the timestamped event log.
- AWS pipeline strip: Simulator → Kinesis → Detector → Geofences → Forecast → AppSync → Driver, each node lights up briefly when its ping arrives. This shows judges that it is real AWS.
- Responsive: under 1024 px it becomes one column (header, KPIs, map, alerts, the rest).

### Driver screen (`/drive`), a phone at 390×844, landscape at 844×390 too

- Before the drive: language choice (हिन्दी / English) as large buttons, a connection check, one big Start button, and the shared nav.
- During the drive: no nav, nothing to tap except mute. Calm state shows big current speed, road and km. **Alert state takes over the whole screen**: hazard red band, big Devanagari or English text ("आगे रुका हुआ ट्रक · 600 मीटर · गति 30 करें" / "Stopped truck ahead · 600 m · slow to 30"), advised speed in a speed-limit sign roundel next to the driver's own speed, a distance countdown bar. Readable at arm's length in one glance. Minimum text 28 px, key number 96 px.
- Always show Live or Not connected, so a quiet screen never looks broken.

### Story page (`/story`)

- Cinematic scroll: hero with a fog-covered expressway at night (keep the existing Three.js scene in `scene3d.ts` and the Blender models, but improve lighting, fog depth and the camera path), then the problem with real-world numbers (fog-related crashes on north Indian expressways), then how it works as a 5-step animated pipeline that mirrors the control room strip, then impact, then a call to open the live control room.
- Keep the *Skip the drive* link, the photo credits (`PhotoCredit.tsx`) and the preloader.
- Must stay smooth on a mid-range Android phone: render on demand, cap DPR at 1.5, no heavy blur filters.

## Shared pieces

- One `SiteNav` across pages with a clear current-page mark.
- A small product mark: a road-sign style shield with a fog line through it, as inline SVG.
- Focus rings visible, all controls reachable by keyboard, colour contrast of at least 4.5:1 for text, `aria-live="polite"` on the alert rail and `assertive` on the driver alert.

## Deliverables

1. The revamped components and CSS in `web/src`, in small commits with conventional messages (`feat(ui): …`, `style: …`).
2. Screenshots of `/`, `/drive` (calm and alert state) and `/story` at 1920×1080 and 390×844. Use `npm run dev` with the local simulator (no AWS needed) by setting `web/.env.local` from `web/.env.example`.
3. A short `docs/UI-REVAMP.md`: what changed and why, before and after, and anything you deliberately did not change.

Before you start coding, give me 2 or 3 short visual directions (a palette swatch, a type sample and the control room layout as an ASCII wireframe), recommend one, then build the one I pick.

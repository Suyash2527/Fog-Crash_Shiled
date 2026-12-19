# UI revamp prompt for GPT-6.3 Astra (Codex)

How to run it: open the repo in Codex, pick **GPT-6.3-Astra** (`codex -m gpt-6.3-astra`), reasoning **high** (or **xhigh** for the whole pass at once). Give it a browser so it can screenshot its own work. Paste everything in the box below as one message. Attach `fog-crash-shield/frontend-preview/control-room-v3-desktop.png`, `driver-screen-v3.png`, `story-calm.png` and `road-sign-graphite.png` from the project files as references of the current look.

---

```text
You are revamping the frontend of Fog Crash Shield, a hackathon project (Winter Hacks, team CodeVerse, judging 20 Dec 2026). It warns drivers on the Yamuna Expressway (Noida to Agra, 165 km, India) about stopped traffic hidden in dense winter fog, in real time, on AWS (Kinesis, Lambda, AppSync Events, DynamoDB, Amazon Location, Polly). The backend is finished and live. Your job is only the look and feel of the web app in /web, so that judges remember it.

## Goal
Make the three screens feel like one calm, premium product: a traffic control room at 2 AM in fog, where nothing shouts until something is actually dangerous, and then the danger is impossible to miss. Judges will watch a 3-minute video and click a live link on a laptop and a phone.

## Screens (React 19 + Vite + Tailwind v4, routes in web/src/App.tsx)
1. `/` Control room (web/src/app/ControlRoom.tsx, web/src/map/*): for a highway operator. Fixed zones that never overlap: header with live status and scenario clock; a status band of four decision numbers (danger zones, visibility vs the 50 m dense-fog mark, cars stopped with queue position, mean speed toward Noida with a 2-minute trend against the 30 km/h line); the map (MapLibre, real OSM road line) with only a legend and two buttons on it; an alert rail (worst first, max five, each says DANGER in words + stretch + speed + visibility + time + "Show on map"); what the test driver hears; a timestamped event log; a bottom bar for presenter demo controls and the AWS pipeline lighting up stage by stage. On phones it becomes one column, alert first.
2. `/drive` Driver screen (web/src/drive/*): a phone on a dashboard. Huge advised speed next to the driver's own speed, distance to danger, connected/not-connected indicator, English/Hindi buttons. A chime plays before the voice speaks. Once driving starts, the nav disappears. Must be readable at arm's length in one glance.
3. `/story` Story landing page (web/src/story/*): a scroll story for judges: fog rolls in, a truck stops at km 127, cars behind can't see it, then the system catches it and drivers slow down. Three.js scene with the sodium street-lamp light, GSAP + Lenis scroll, a "Skip the drive" link to the explanation.

## Design direction (decided by the team, do not change)
Style "Calm control room":
- No divider lines or boxed cards; group with space and type size instead.
- Big numbers in Overpass 800; labels in IBM Plex Sans; data/timestamps in IBM Plex Mono; Hindi in IBM Plex Sans Devanagari.
- Pill-shaped buttons.
- Things enter by rising slightly out of a blur (opacity + translateY 8-16px + blur 8px to 0, 400-600 ms, ease cubic-bezier(0.16,1,0.3,1)).
- Alerts get a soft red glow and at most two slow pulses (under 2 Hz). No pulsing anything else.
- Respect prefers-reduced-motion everywhere: no blur-rise, no pulses, no scroll-jacking.

Palette "road-sign graphite" (only these colours; tokens already in web/src/styles/tokens.css):
ink #121314 (page), asphalt #1A1C1E (raised surfaces), line #2A2D30 (rare hairlines only), text #F4F4F2, muted #9A9C9E, caution yellow #FFD23F (slow / accent), hazard red #FF3B30 (stopped / danger only), clear green #34C77B (flowing). The 3D sodium-lamp light in the story stays physically orange; that is light, not UI colour.
Scales already in tokens.css: type 14/16/20/28/40/64/96 px, spacing 4/8/12/16/24/32/48/64/96/128, radius 0-4 px (except pills). Use only these.

Rules from our control-room research (docs/UX-REVIEW.md): red means danger and nothing else; every alarm uses a word and a shape as well as colour; critical information top-left; 3-5 decision numbers, each against a threshold or trend; phones are alert-first.

Banned: gradients as decoration, glassmorphism, emoji, stock "AI" glows, purple, Inter/Roboto, generic SaaS cards with drop shadows, placeholder text or round fake numbers, new features nobody asked for.

## Hard constraints
- Do not change anything outside /web. Do not change the data contracts in web/src/realtime/* (feed.ts, events.ts, control.ts) or the map layer data; restyle the components that consume them.
- Live AWS details that must survive: keep `unwrap()` in web/src/realtime/feed.ts (Amplify's AppSync Events client delivers `{ id, type, event }`; without it the live site shows no cars), and keep the header connection wording (Live / Reconnecting / Waiting for feed, then the source: AWS, Local simulator, Local AWS emulator or No feed). The deployed site is https://main.d1cpk0nvl9bfxu.amplifyapp.com for comparison.
- Keep every existing behaviour: live AWS feed, local simulator feed (VITE_LOCAL_FEED), demo controls with the control token, EN/HI voice with chime, "Follow test driver", "Show on map", Skip-the-drive link, OSM/CARTO attribution and photo credits.
- Keep bundle lean: no new UI kit or icon font. Inline SVG icons are fine. Any new dependency needs a one-line reason.
- Accessibility: WCAG AA contrast on ink, visible keyboard focus rings (caution yellow), aria-live="assertive" on new danger alerts, all controls reachable by keyboard.
- Performance: story page keeps 60 fps on a mid laptop; lazy-load Three.js and models; Lighthouse performance 85+ on /.

## How to work
1. Read web/src/styles/tokens.css, docs/UX-REVIEW.md and the three screen folders first. Outline your plan in a few lines before editing.
2. Start with shared pieces (tokens, SiteNav, a Number/Stat component, Pill button, Alert item, blur-rise motion helper), then the control room, then the driver screen, then the story.
3. Run the app with the local simulator: in one terminal `cd backend && python -m functions.simulator.serve --port 8787`, in another put `VITE_LOCAL_FEED=http://localhost:8787/events` in web/.env.local (move any AWS values aside first) and run `cd web && npm run dev`. Start a scenario from the control room so the km 127 stopped truck creates a danger zone.
4. After each screen, screenshot it at 1440x900 and 390x844 (and /drive in landscape 844x390). Compare against this brief and fix what is off: wrong colours or fonts, overflow, off-scale spacing, anything overlapping the map, alerts that are hard to see. Check the danger moment specifically: before, during and after the alert.
5. Before you finish: `cd web && npm test && npm run lint && npm run build` must all pass. Do not skip or delete tests; update a test only when the visible text it checks changed on purpose, and say so.

## Done means
- All three screens restyled to this brief, desktop and phone, with before/after screenshots saved in web/screenshots/.
- Tests, lint and build pass.
- A short summary: what changed per screen, any new dependency and why, anything you could not do and why.
```

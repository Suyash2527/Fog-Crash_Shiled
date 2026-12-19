# Fog Crash Shield — visual verification

19 December 2026. Local simulator, real road geometry and CARTO/OpenStreetMap tiles.

## Before and after

| Screen | Before | After |
| --- | --- | --- |
| Control room, desktop danger | [Before](before/control-danger-1440x900.png) | [After](after/control-danger-1440x900.png) |
| Control room, phone danger | [Before](before/control-danger-390x844.png) | [After](after/control-danger-390x844.png) |
| Driver, portrait warning | [Before](before/drive-danger-390x844.png) | [After](after/drive-danger-390x844.png) |
| Driver, landscape warning | [Before](before/drive-danger-844x390.png) | [After](after/drive-danger-844x390.png) |
| Story, desktop | [Before](before/story-hero-1440x900.png) | [After](after/story-hero-1440x900.png) |
| Story, phone | [Before](before/story-hero-390x844.png) | [After](after/story-hero-390x844.png) |

Both folders also contain the clear state, driver setup, and story explanation. The after folder adds Hindi, natural warning clearance, the deferred mobile map action, reduced motion, and the fog/truck/warning chapters at both sizes. Intermediate iterations are retained in control-pass and driver-pass.

## Validation

- `npm test`: 11 files, 32 tests passed. No tests deleted, skipped, or rewritten.
- `npm run lint`: exit 0. Existing warnings remain in the vendored public/draco JavaScript.
- `npm run build`: exit 0. Vite still reports large lazy MapLibre and Three.js chunks.
- Production-preview Lighthouse: desktop **100 performance / 100 accessibility**; throttled mobile **94 performance / 100 accessibility**. Full reports: [desktop](lighthouse-desktop.json), [mobile](lighthouse-mobile.json). These use the local feed; deployed AWS/network results can differ.
- Browser results: [screen checks](after/checks.json), [story, frame timing, and focus](after/story-checks.json).
- Story frame sample: median 6.1 ms, p95 12.1 ms over 752 frames on this machine in headless Chrome. This is not certification on a physical mid-range laptop.
- Browser checks cover EN/HI rendering, navigation hiding after Start drive, natural warning clearance, mobile map loading, no horizontal overflow, skip link, reduced motion, and the yellow keyboard focus ring. Voice implementation is unchanged and its existing tests pass; physical speaker output was not listening-tested.

## Reproduce

Run the existing backend simulator with bytecode writes disabled if keeping the backend directory untouched:

```powershell
cd backend
$env:PYTHONDONTWRITEBYTECODE='1'
python -m functions.simulator.serve --port 8787
```

The existing AWS `.env.local` is preserved. Local visual checks use the ignored `.env.revamp.local`, which sets the localhost feed and empties the AWS client values for this mode only:

```powershell
cd web
npm run dev -- --host 127.0.0.1 --mode revamp
```

`scripts/visual-check.mjs` and `scripts/story-check.mjs` accept `PLAYWRIGHT_PATH` pointing to an installed Playwright package; Chrome is used. `scripts/audit.mjs` also accepts `LIGHTHOUSE_PATH` pointing to Lighthouse's core/index.js and expects a local-mode production preview on port 4173. These verification tools were already cached on the machine. No project dependency was added.

## Scope

All implementation changes are under web. Realtime contracts, unwrap(), map-layer data, backend, audio/chime logic, source wording, control token flow, attribution, and photo credits are preserved. The map camera now respects reduced motion. Phone map loading replays current cars, fog and zones, including a pending Show on map action.

The final normal production build uses the preserved AWS configuration. No deployment was performed.

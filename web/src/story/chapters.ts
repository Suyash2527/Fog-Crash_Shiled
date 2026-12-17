// The /story run as pure functions of scroll progress p (0 to 1), so the 3D scene, the SVG strip
// and the HUD numerals always agree. Numbers follow backend/fcs/config.py where they exist.

export const FOG_FROM_KM = 120
export const TRUCK_KM = 127
export const ZONE_FROM_KM = 125.5 // the danger zone the pipeline draws back from the stop
export const CRUISE_KMH = 90
export const ADVISED_KMH = 40
export const STOP_KM = 126.93 // where the driver's car comes to rest, 70 m short of the truck

export type Chapter = { n: number; km: string; title: string; body: string }

export const CHAPTERS: Chapter[] = [
  {
    n: 1,
    km: '110',
    title: 'Clear night. Ninety and steady.',
    body: 'Two in the morning on the Yamuna Expressway. Three lanes each way, sodium lamps every thirty metres, traffic holding 90 km/h.',
  },
  {
    n: 2,
    km: '120',
    title: 'The fog comes in from the fields.',
    body: 'Past km 120 the lamps turn into smudges. Visibility falls to 40 metres. At 90 km/h that is 1.6 seconds of road.',
  },
  {
    n: 3,
    km: '127',
    title: 'A truck stops dead. Nobody behind can see it.',
    body: 'A loaded truck brakes hard at km 127 and stands in the middle lane. The cars behind are still doing 90. Their headlights reach the fog and nothing else.',
  },
  {
    n: 4,
    km: '127 → 125.5',
    title: 'The road reports it before anyone sees it.',
    body: 'Car positions stream into Kinesis every second. A Lambda sees a 500 m segment drop below 30 km/h, Amazon Location opens a geofence, and the danger zone draws back along the road from the stop.',
  },
  {
    n: 5,
    km: '126.9',
    title: 'Slow to 40. Then stop. Seventy metres to spare.',
    body: 'The driver hears it before the fog shows anything: "Stopped traffic ahead. Slow to 40." The speed comes down, and the car stops short of the queue.',
  },
]

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))

/** Which chapter (0 to 4) progress p falls in. */
export function chapterAt(p: number): number {
  return Math.min(CHAPTERS.length - 1, Math.floor(clamp(p) * CHAPTERS.length))
}

/** Progress within the current chapter, 0 to 1. */
export function chapterProgress(p: number): number {
  const c = clamp(p) * CHAPTERS.length
  return p >= 1 ? 1 : c - Math.floor(c)
}

const BRAKE_FROM = 0.8 // chapter 5 starts here; the driver brakes through it

/** Driver position in km. Cruises 110 to 126.4 through chapters 1 to 4, then brakes to a stop. */
export function driverKm(p: number): number {
  const q = clamp(p)
  const cruiseEnd = 125.2
  if (q < BRAKE_FROM) return 110 + (cruiseEnd - 110) * (q / BRAKE_FROM)
  const u = (q - BRAKE_FROM) / (1 - BRAKE_FROM)
  return cruiseEnd + (STOP_KM - cruiseEnd) * (1 - (1 - u) ** 2)
}

/** Driver speed in km/h: 90 until the warning, then a steady deceleration to 0. */
export function driverSpeed(p: number): number {
  const q = clamp(p)
  if (q < BRAKE_FROM) return CRUISE_KMH
  const u = (q - BRAKE_FROM) / (1 - BRAKE_FROM)
  return Math.max(0, Math.round(CRUISE_KMH * (1 - u)))
}

/** Visibility in metres: 1000 m clear, falling to 40 m through chapter 2. */
export function visibilityM(p: number): number {
  const q = clamp(p)
  if (q < 0.2) return 1000
  if (q >= 0.4) return 40
  const u = (q - 0.2) / 0.2
  return Math.round(1000 * Math.pow(40 / 1000, u))
}

/** Fog amount 0 to 1 used for density and tint. */
export function fogAmount(p: number): number {
  return clamp((p - 0.18) / 0.22)
}

/** Truck brake: 0 before chapter 3, 1 once it has stopped. */
export function truckBraking(p: number): number {
  return clamp((p - 0.42) / 0.08)
}

/** How much of the danger zone has drawn back from the truck, 0 to 1 (chapter 4). */
export function zoneDrawn(p: number): number {
  return clamp((p - 0.62) / 0.14)
}

/** Driver brake lights, 0 to 1. */
export function driverBraking(p: number): number {
  const q = clamp(p)
  if (q < BRAKE_FROM) return 0
  return q > 0.995 ? 0.6 : 1
}

/** Chapter 4 cuts to a high view so the zone can be seen drawing back through the fog. 0 to 1. */
export function overview(p: number): number {
  const up = clamp((p - 0.6) / 0.05)
  const down = clamp((p - 0.8) / 0.06)
  const s = (t: number) => t * t * (3 - 2 * t)
  return s(up) * (1 - s(down))
}

/** The stopped truck comes out of the fog as the driver pulls up, 0 to 1. */
export function reveal(p: number): number {
  return clamp((p - 0.93) / 0.07)
}

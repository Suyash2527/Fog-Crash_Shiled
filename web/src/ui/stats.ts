import type { Car } from '../map/layers/cars'

export interface Stats {
  ts: number
  n: number
  north: { n: number; mean: number }
  south: { n: number; mean: number }
  slow: number
  stopped: number
  slowest: Car | null
  driver: Car | null
  /** km span of stopped traffic on the N carriageway (the queue), if any */
  queue: { from: number; to: number; n: number } | null
}

export function summarise(ts: number, cars: Car[]): Stats {
  const traffic = cars.filter((c) => c.kind !== 'driver')
  const side = (d: 'N' | 'S') => {
    const s = traffic.filter((c) => c.dir === d)
    return { n: s.length, mean: s.reduce((a, c) => a + c.speed_kmh, 0) / Math.max(1, s.length) }
  }
  const slowest = traffic.reduce<Car | null>((m, c) => (!m || c.speed_kmh < m.speed_kmh ? c : m), null)
  const stoppedN = traffic.filter((c) => c.dir === 'N' && c.speed_kmh < 5)
  const kms = stoppedN.map((c) => c.km)
  return {
    ts,
    n: cars.length,
    north: side('N'),
    south: side('S'),
    slow: traffic.filter((c) => c.speed_kmh < 30).length,
    stopped: traffic.filter((c) => c.speed_kmh < 5).length,
    slowest,
    driver: cars.find((c) => c.kind === 'driver') ?? null,
    queue: stoppedN.length ? { from: Math.min(...kms), to: Math.max(...kms), n: stoppedN.length } : null,
  }
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

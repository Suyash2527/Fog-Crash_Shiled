// Cars as a GeoJSON circle layer. Positions are interpolated over the second between
// batches with requestAnimationFrame and pushed with setData (no React re-render per tick).
import type { ExpressionSpecification, GeoJSONSource, Map as MlMap } from 'maplibre-gl'

export interface Car {
  car_id: string
  ts: number
  lng: number
  lat: number
  km: number
  dir: 'N' | 'S'
  speed_kmh: number
  kind: 'car' | 'bus' | 'truck' | 'driver'
  visibility_m: number
}
export interface CarsEvent {
  type: 'cars'
  ts: number
  cars: Car[]
}

const SOURCE = 'fcs-cars'
const TWEEN_MS = 1000

// Speed ramp: under 25 km/h hazard, 50 sodium, 90+ clear (tokens.css).
export const SPEED_COLOR = [
  'interpolate', ['linear'], ['get', 'speed_kmh'],
  25, '#FF4A3D',
  50, '#F2A33A',
  90, '#39D39B',
] as unknown as ExpressionSpecification

type Tracked = { from: [number, number]; to: [number, number]; car: Car }

export function isCarsEvent(d: unknown): d is CarsEvent {
  return typeof d === 'object' && d !== null && (d as CarsEvent).type === 'cars' && Array.isArray((d as CarsEvent).cars)
}

export function lerp(a: [number, number], b: [number, number], t: number): [number, number] {
  const k = Math.min(1, Math.max(0, t))
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]
}

export class CarsLayer {
  private tracked = new Map<string, Tracked>()
  private batchAt = 0
  private raf = 0
  private map: MlMap

  constructor(map: MlMap) {
    this.map = map
    map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
    map.addLayer({
      id: 'fcs-cars',
      type: 'circle',
      source: SOURCE,
      filter: ['!=', ['get', 'kind'], 'driver'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          9, ['match', ['get', 'kind'], ['bus', 'truck'], 3, 2],
          13, ['match', ['get', 'kind'], ['bus', 'truck'], 6, 4],
          17, ['match', ['get', 'kind'], ['bus', 'truck'], 10, 7]],
        'circle-color': SPEED_COLOR,
        'circle-stroke-color': '#090C10',
        'circle-stroke-width': 1,
      },
    })
    map.addLayer({
      id: 'fcs-driver',
      type: 'circle',
      source: SOURCE,
      filter: ['==', ['get', 'kind'], 'driver'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 5, 13, 8, 17, 12],
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': '#E6EBF0',
        'circle-stroke-width': 2.5,
      },
    })
    this.tick = this.tick.bind(this)
    this.raf = requestAnimationFrame(this.tick)
  }

  update(ev: CarsEvent) {
    const now = performance.now()
    const t = (now - this.batchAt) / TWEEN_MS
    const seen = new Set<string>()
    for (const car of ev.cars) {
      seen.add(car.car_id)
      const prev = this.tracked.get(car.car_id)
      const from = prev ? lerp(prev.from, prev.to, t) : ([car.lng, car.lat] as [number, number])
      this.tracked.set(car.car_id, { from, to: [car.lng, car.lat], car })
    }
    for (const id of [...this.tracked.keys()]) if (!seen.has(id)) this.tracked.delete(id)
    this.batchAt = now
  }

  private tick() {
    const t = (performance.now() - this.batchAt) / TWEEN_MS
    const features = [...this.tracked.values()].map(({ from, to, car }) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: lerp(from, to, t) },
      properties: { car_id: car.car_id, kind: car.kind, speed_kmh: car.speed_kmh, dir: car.dir },
    }))
    const src = this.map.getSource(SOURCE) as GeoJSONSource | undefined
    src?.setData({ type: 'FeatureCollection', features })
    this.raf = requestAnimationFrame(this.tick)
  }

  destroy() {
    cancelAnimationFrame(this.raf)
  }
}

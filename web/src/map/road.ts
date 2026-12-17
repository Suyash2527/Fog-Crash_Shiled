// Road maths on the bundled expressway line (km from the Greater Noida end), mirroring backend/fcs/road.py.
export type LngLat = [number, number]

const R = 6_371_008.8
export function haversineM(a: LngLat, b: LngLat): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b[1] - a[1])
  const dLng = toRad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export class RoadLine {
  readonly coords: LngLat[]
  readonly cumKm: number[]
  readonly lengthKm: number

  constructor(coords: LngLat[]) {
    this.coords = coords
    this.cumKm = [0]
    for (let i = 1; i < coords.length; i++) this.cumKm.push(this.cumKm[i - 1] + haversineM(coords[i - 1], coords[i]) / 1000)
    this.lengthKm = this.cumKm[this.cumKm.length - 1]
  }

  static fromGeoJSON(fc: { features: Array<{ geometry: { coordinates: number[][] } }> }) {
    return new RoadLine(fc.features[0].geometry.coordinates.map((c) => [c[0], c[1]] as LngLat))
  }

  private locate(km: number): [number, number] {
    const k = Math.min(Math.max(km, 0), this.lengthKm)
    let lo = 0
    let hi = this.cumKm.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (this.cumKm[mid] <= k) lo = mid
      else hi = mid
    }
    const seg = this.cumKm[lo + 1] - this.cumKm[lo]
    return [lo, seg === 0 ? 0 : (k - this.cumKm[lo]) / seg]
  }

  pointAt(km: number): LngLat {
    const [i, t] = this.locate(km)
    const a = this.coords[i]
    const b = this.coords[i + 1]
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  }

  slice(kmFrom: number, kmTo: number): LngLat[] {
    const a = Math.min(kmFrom, kmTo)
    const b = Math.max(kmFrom, kmTo)
    const out: LngLat[] = [this.pointAt(a)]
    this.cumKm.forEach((k, i) => {
      if (k > a && k < b) out.push(this.coords[i])
    })
    out.push(this.pointAt(b))
    return out
  }
}

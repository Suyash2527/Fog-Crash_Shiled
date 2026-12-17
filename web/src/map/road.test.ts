import { describe, expect, it } from 'vitest'
import { RoadLine, haversineM } from './road'

const line = new RoadLine([
  [77.5, 28.0],
  [77.5, 28.1],
  [77.6, 28.1],
])

describe('RoadLine', () => {
  it('measures length in km', () => {
    const expected = (haversineM([77.5, 28.0], [77.5, 28.1]) + haversineM([77.5, 28.1], [77.6, 28.1])) / 1000
    expect(line.lengthKm).toBeCloseTo(expected, 6)
  })
  it('clamps km to the ends', () => {
    expect(line.pointAt(-3)).toEqual([77.5, 28.0])
    expect(line.pointAt(999)).toEqual([77.6, 28.1])
  })
  it('slices the requested stretch', () => {
    const pts = line.slice(5, 15)
    let km = 0
    for (let i = 1; i < pts.length; i++) km += haversineM(pts[i - 1], pts[i]) / 1000
    expect(km).toBeCloseTo(10, 3)
  })
})

import { describe, expect, it } from 'vitest'
import { zonesCollection } from './zones'
import type { ZoneMsg } from '../../realtime/feed'

const zone = (id: string, polygon?: [number, number][]): ZoneMsg => ({
  type: 'zone_open', zone_id: id, dir: 'N', km: 126.75, km_lo: 126.55, km_hi: 128.25, speed_kmh: 0, visibility_m: 40, ts: 1, polygon,
})

describe('zonesCollection', () => {
  it('makes one polygon feature per zone that has a ring', () => {
    const ring: [number, number][] = [[77, 27], [77.01, 27], [77.01, 27.01], [77, 27]]
    const fc = zonesCollection(new Map([['a', zone('a', ring)], ['b', zone('b')]]))
    expect(fc.features).toHaveLength(1)
    expect(fc.features[0].properties).toEqual({ zone_id: 'a', dir: 'N' })
  })
})

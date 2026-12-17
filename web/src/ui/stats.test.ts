import { describe, expect, it } from 'vitest'
import type { Car } from '../map/layers/cars'
import { clock, summarise } from './stats'

const car = (id: string, dir: 'N' | 'S', km: number, speed: number, kind: Car['kind'] = 'car'): Car => ({
  car_id: id, ts: 0, lng: 0, lat: 0, km, dir, speed_kmh: speed, kind, visibility_m: 40,
})

describe('summarise', () => {
  const cars = [car('a', 'N', 127.0, 0, 'truck'), car('b', 'N', 127.1, 2), car('c', 'N', 128, 80), car('d', 'S', 120, 90), car('driver', 'N', 131, 90, 'driver')]
  const s = summarise(1, cars)
  it('averages each carriageway without the driver', () => {
    expect(s.north).toEqual({ n: 3, mean: (0 + 2 + 80) / 3 })
    expect(s.south).toEqual({ n: 1, mean: 90 })
  })
  it('finds the queue on the N side', () => {
    expect(s.queue).toEqual({ from: 127.0, to: 127.1, n: 2 })
    expect(s.stopped).toBe(2)
    expect(s.slowest?.car_id).toBe('a')
    expect(s.driver?.car_id).toBe('driver')
  })
  it('has no queue when traffic flows', () => {
    expect(summarise(1, [car('c', 'N', 128, 80)]).queue).toBeNull()
  })
})

describe('clock', () => {
  it('formats mm:ss', () => {
    expect(clock(0)).toBe('00:00')
    expect(clock(185.7)).toBe('03:05')
    expect(clock(-3)).toBe('00:00')
  })
})

import { describe, expect, it } from 'vitest'
import { chapterAt, driverKm, driverSpeed, STOP_KM, TRUCK_KM, visibilityM, zoneDrawn } from './chapters'

describe('story run', () => {
  it('walks through five chapters', () => {
    expect([0, 0.21, 0.41, 0.61, 0.81, 1].map(chapterAt)).toEqual([0, 1, 2, 3, 4, 4])
  })
  it('starts at km 110 at cruise and stops short of the truck', () => {
    expect(driverKm(0)).toBe(110)
    expect(driverSpeed(0)).toBe(90)
    expect(driverSpeed(1)).toBe(0)
    expect(driverKm(1)).toBeCloseTo(STOP_KM)
    expect(TRUCK_KM - driverKm(1)).toBeGreaterThan(0.05)
  })
  it('never moves backwards and never speeds up', () => {
    let km = -1
    let v = 999
    for (let i = 0; i <= 200; i++) {
      const p = i / 200
      expect(driverKm(p)).toBeGreaterThanOrEqual(km)
      expect(driverSpeed(p)).toBeLessThanOrEqual(v)
      km = driverKm(p)
      v = driverSpeed(p)
    }
  })
  it('drops visibility to 40 m by chapter 3 and draws the zone in chapter 4', () => {
    expect(visibilityM(0.1)).toBe(1000)
    expect(visibilityM(0.45)).toBe(40)
    expect(zoneDrawn(0.5)).toBe(0)
    expect(zoneDrawn(0.8)).toBe(1)
  })
})

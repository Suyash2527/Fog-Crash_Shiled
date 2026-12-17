import { describe, expect, it } from 'vitest'
import { fogDensity } from './fog'

describe('fogDensity', () => {
  it('is thicker when visibility is lower', () => {
    expect(fogDensity(30)).toBeGreaterThan(fogDensity(100))
    expect(fogDensity(100)).toBeGreaterThan(fogDensity(200))
  })
  it('stays within a readable range', () => {
    for (const v of [1, 20, 40, 200, 1000, 5000]) {
      expect(fogDensity(v)).toBeGreaterThanOrEqual(0.12)
      expect(fogDensity(v)).toBeLessThanOrEqual(0.8)
    }
  })
})

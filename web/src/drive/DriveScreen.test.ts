import { describe, expect, it, vi } from 'vitest'

vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }))
vi.mock('aws-amplify/data', () => ({ events: { connect: vi.fn() } }))

import { distanceLabel } from './DriveScreen'

describe('distanceLabel', () => {
  it('shows km above a kilometre and rounds metres to 50', () => {
    expect(distanceLabel(2498)).toBe('2.5 km')
    expect(distanceLabel(287)).toBe('300 m')
    expect(distanceLabel(undefined)).toBe('')
  })
})

describe('approach', () => {
  it('runs from 0 at 3 km to 1 at the stop', async () => {
    const { approach } = await import('./DriveScreen')
    expect(approach(3000)).toBe(0)
    expect(approach(1500)).toBe(0.5)
    expect(approach(0)).toBe(1)
    expect(approach(5000)).toBe(0)
  })
})

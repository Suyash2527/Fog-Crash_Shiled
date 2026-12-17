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

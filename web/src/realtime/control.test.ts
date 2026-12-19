import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_STATE, cleanToken, mergeState } from './control'

vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }))
vi.mock('aws-amplify/data', () => ({ events: { connect: vi.fn() } }))

describe('cleanToken', () => {
  it('drops spaces, quotes and Markdown backticks from a pasted token', () => {
    expect(cleanToken('  `Z68dik` ')).toBe('Z68dik')
    expect(cleanToken('"Z68dik"')).toBe('Z68dik')
    expect(cleanToken('Z68dik')).toBe('Z68dik')
  })
})

describe('mergeState', () => {
  it('turns a bare AWS { status } answer into a complete state', () => {
    const s = mergeState(null, { status: 'RUNNING' })
    expect(s.status).toBe('RUNNING')
    expect(s.fog).toEqual(DEFAULT_STATE.fog)
    expect(s.elapsed_s).toBe(0)
  })
  it('keeps the clock on pause and updates only the fog it was given', () => {
    const running = { ...DEFAULT_STATE, status: 'RUNNING' as const, elapsed_s: 95 }
    expect(mergeState(running, { status: 'PAUSED' }).elapsed_s).toBe(95)
    expect(mergeState(running, { fog: { km_from: 120, km_to: 135, visibility_m: 80 } }).fog.visibility_m).toBe(80)
  })

  it('puts the clock back to zero when AWS reports the scenario stopped', () => {
    const running = mergeState(null, { status: 'RUNNING', elapsed_s: 296 })
    expect(mergeState(running, { status: 'STOPPED' }).elapsed_s).toBe(0)
  })
})

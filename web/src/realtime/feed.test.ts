import { describe, expect, it, vi } from 'vitest'
import { dispatch, unwrap } from './feed'

vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }))
vi.mock('aws-amplify/data', () => ({ events: { connect: vi.fn() } }))

function handlers() {
  return { cars: vi.fn(), pipeline: vi.fn(), state: vi.fn(), reset: vi.fn(), zone: vi.fn(), driver: vi.fn() }
}

describe('dispatch', () => {
  it('routes each message type to its handler', () => {
    const h = handlers()
    dispatch({ type: 'cars', ts: 1, cars: [] }, h)
    dispatch({ type: 'pipeline', stage: 'kinesis', n: 50 }, h)
    dispatch({ type: 'state', status: 'RUNNING' }, h)
    dispatch({ type: 'reset' }, h)
    expect(h.cars).toHaveBeenCalledOnce()
    expect(h.pipeline).toHaveBeenCalledWith({ type: 'pipeline', stage: 'kinesis', n: 50 })
    expect(h.state).toHaveBeenCalledOnce()
    expect(h.reset).toHaveBeenCalledOnce()
  })
  it('routes zones and driver messages', () => {
    const h = handlers()
    dispatch({ type: 'zone_open', zone_id: 'N-253' }, h)
    dispatch({ type: 'zone_clear', zone_id: 'N-253' }, h)
    dispatch({ type: 'advisory', text: 'Slow to 20.' }, h)
    dispatch({ type: 'clear' }, h)
    expect(h.zone).toHaveBeenCalledTimes(2)
    expect(h.driver).toHaveBeenCalledTimes(2)
  })
  it('ignores junk', () => {
    const h = handlers()
    dispatch(null, h)
    dispatch('x', h)
    dispatch({ type: 'cars' }, h)
    dispatch({ type: 'unknown' }, h)
    expect([h.cars, h.pipeline, h.state, h.reset].every((f) => f.mock.calls.length === 0)).toBe(true)
  })
})

describe('unwrap', () => {
  it('opens the Amplify Events envelope', () => {
    const msg = { type: 'cars', ts: 1, cars: [] }
    expect(unwrap({ id: 'x', type: 'data', event: msg })).toEqual(msg)
    expect(unwrap({ id: 'x', type: 'data', event: JSON.stringify(msg) })).toEqual(msg)
  })
  it('passes a bare message or JSON string through', () => {
    const msg = { type: 'reset' }
    expect(unwrap(msg)).toEqual(msg)
    expect(unwrap(JSON.stringify(msg))).toEqual(msg)
  })
})

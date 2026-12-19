import { describe, expect, it, vi } from 'vitest'
import { subscribeWithRetry, type ChannelLike, type ConnectFn } from './events'

vi.mock('aws-amplify', () => ({ Amplify: { configure: vi.fn() } }))
vi.mock('aws-amplify/data', () => ({ events: { connect: vi.fn() } }))

function fakeChannel(behaviour: 'error' | 'ok', onSubscribe: () => void): ChannelLike {
  return {
    subscribe(observer) {
      onSubscribe()
      if (behaviour === 'error') queueMicrotask(() => observer.error(new Error('socket closed')))
      else queueMicrotask(() => observer.next({ type: 'cars', cars: [] }))
      return { unsubscribe: () => {} }
    },
    close: () => {},
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('subscribeWithRetry', () => {
  it('reconnects with capped backoff', async () => {
    const delays: number[] = []
    const pending: Array<() => void> = []
    let subscribes = 0
    let calls = 0
    const connect: ConnectFn = async () => {
      calls += 1
      return fakeChannel(calls <= 3 ? 'error' : 'ok', () => (subscribes += 1))
    }
    const received: unknown[] = []
    const stop = subscribeWithRetry(connect, '/fcs/cars', (d) => received.push(d), {
      schedule: (fn, ms) => {
        delays.push(ms)
        pending.push(fn)
        return pending.length
      },
      cancel: () => {},
    })
    for (let i = 0; i < 6; i++) {
      await flush()
      pending.shift()?.()
    }
    await flush()
    expect(delays).toEqual([1000, 2000, 4000])
    expect(subscribes).toBe(4)
    expect(received).toHaveLength(1)
    stop()
  })

  it('caps the backoff at 8 s', async () => {
    const delays: number[] = []
    const pending: Array<() => void> = []
    const connect: ConnectFn = () => Promise.reject(new Error('offline'))
    const stop = subscribeWithRetry(connect, '/fcs/cars', () => {}, {
      schedule: (fn, ms) => {
        delays.push(ms)
        pending.push(fn)
        return 0
      },
      cancel: () => {},
    })
    for (let i = 0; i < 6; i++) {
      await flush()
      pending.shift()?.()
    }
    expect(delays.slice(0, 6)).toEqual([1000, 2000, 4000, 8000, 8000, 8000])
    stop()
  })

  it('stops retrying after unsubscribe', async () => {
    const delays: number[] = []
    const connect: ConnectFn = () => Promise.reject(new Error('offline'))
    const stop = subscribeWithRetry(connect, '/fcs/cars', () => {}, {
      schedule: (_fn, ms) => delays.push(ms),
      cancel: () => {},
    })
    stop()
    await flush()
    expect(delays).toEqual([])
  })

  it('reports live as soon as the subscription opens, before any data', async () => {
    const statuses: string[] = []
    const quiet: ChannelLike = { subscribe: () => ({ unsubscribe: () => {} }), close: () => {} }
    const stop = subscribeWithRetry(async () => quiet, '/fcs/cars', () => {}, { onStatus: (s) => statuses.push(s) })
    await flush()
    expect(statuses).toEqual(['connecting', 'live'])
    stop()
  })
})

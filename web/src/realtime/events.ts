// AppSync Events: connect + subscribe + reconnect with capped backoff.
import { Amplify } from 'aws-amplify'
import { events } from 'aws-amplify/data'

export const BACKOFF_MS = [1000, 2000, 4000, 8000] as const

export interface ChannelLike {
  subscribe(observer: { next: (data: unknown) => void; error: (err: unknown) => void }): {
    unsubscribe(): void
  }
  close(): void
}
export type ConnectFn = (channel: string) => Promise<ChannelLike>

export interface RetryOptions {
  /** Schedules a retry; defaults to setTimeout. Injected by tests. */
  schedule?: (fn: () => void, ms: number) => unknown
  cancel?: (handle: unknown) => void
  onStatus?: (status: ConnectionStatus) => void
}
export type ConnectionStatus = 'connecting' | 'live' | 'retrying' | 'closed'

/**
 * Subscribe to `channel`, and on any connect or subscription error retry after
 * 1, 2, 4, then 8 s (capped), resubscribing each time. Backoff resets once data arrives.
 * Returns an unsubscribe function.
 */
export function subscribeWithRetry(
  connect: ConnectFn,
  channel: string,
  onData: (data: unknown) => void,
  opts: RetryOptions = {},
): () => void {
  const schedule = opts.schedule ?? ((fn, ms) => setTimeout(fn, ms))
  const cancel = opts.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const status = opts.onStatus ?? (() => {})
  let attempt = 0
  let closed = false
  let current: { ch?: ChannelLike; sub?: { unsubscribe(): void } } = {}
  let timer: unknown = null

  const teardown = () => {
    try {
      current.sub?.unsubscribe()
      current.ch?.close()
    } catch {
      /* already gone */
    }
    current = {}
  }

  const retry = () => {
    if (closed || timer !== null) return
    teardown()
    const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
    attempt += 1
    status('retrying')
    timer = schedule(() => {
      timer = null
      open()
    }, delay)
  }

  const open = () => {
    if (closed) return
    status('connecting')
    connect(channel).then(
      (ch) => {
        if (closed) return ch.close()
        current.ch = ch
        current.sub = ch.subscribe({
          next: (data) => {
            attempt = 0
            status('live')
            onData(data)
          },
          error: () => retry(),
        })
        // Subscribed means warnings can reach this screen, even while the road is quiet and nothing
        // has been published yet (an idle scenario sends no messages). Data keeps confirming it.
        if (current.sub) status('live')
      },
      () => retry(),
    )
  }

  // A laptop waking up or Wi-Fi coming back: don't wait for the backoff.
  const onOnline = () => {
    if (closed) return
    if (timer !== null) {
      cancel(timer)
      timer = null
    }
    attempt = 0
    teardown()
    open()
  }
  if (typeof window !== 'undefined') window.addEventListener('online', onOnline)

  open()
  return () => {
    closed = true
    if (timer !== null) cancel(timer)
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline)
    teardown()
    status('closed')
  }
}

let configured = false
export function eventsConfigured(): boolean {
  return Boolean(import.meta.env.VITE_EVENTS_HTTP && import.meta.env.VITE_EVENTS_API_KEY)
}

function configure() {
  if (configured) return
  Amplify.configure({
    API: {
      Events: {
        endpoint: `https://${import.meta.env.VITE_EVENTS_HTTP}/event`,
        region: import.meta.env.VITE_AWS_REGION ?? 'ap-south-1',
        defaultAuthMode: 'apiKey',
        apiKey: import.meta.env.VITE_EVENTS_API_KEY,
      },
    },
  })
  configured = true
}

/** Subscribe to an AppSync Events channel (e.g. "/fcs/cars"). Returns an unsubscribe function. */
export function connectChannel(
  channel: string,
  onData: (data: unknown) => void,
  onStatus?: (s: ConnectionStatus) => void,
): () => void {
  configure()
  const connect: ConnectFn = (ch) => events.connect(ch) as unknown as Promise<ChannelLike>
  return subscribeWithRetry(connect, channel, onData, { onStatus })
}

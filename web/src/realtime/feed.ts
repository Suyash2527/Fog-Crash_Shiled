// Where live data comes from: AppSync Events (deployed) or the local SSE simulator (no AWS).
// Both deliver the same message shapes, so the UI does not care which one is running.
import { connectChannel, eventsConfigured, type ConnectionStatus } from './events'
import type { CarsEvent } from '../map/layers/cars'

export type FeedSource = 'aws' | 'local' | 'none'

export interface ScenarioState {
  status: 'IDLE' | 'RUNNING' | 'PAUSED' | 'FINISHED' | 'STOPPED'
  elapsed_s: number
  duration_s: number
  trigger_at_s: number
  trigger_stop_s: number
  speed: number
  lang?: 'en' | 'hi'
  zones_open?: number
  fog: { km_from: number; km_to: number; visibility_m: number }
  /** 'local-aws' when the real Lambdas run on the Moto emulator (backend/localaws). */
  backend?: 'local-aws'
}
export interface PipelinePing {
  type: 'pipeline'
  stage: string
  n?: number
  ts?: number
}
export interface ZoneMsg {
  type: 'zone_open' | 'zone_clear'
  zone_id: string
  dir: 'N' | 'S'
  km: number
  km_lo: number
  km_hi: number
  speed_kmh: number
  visibility_m: number
  ts: number
  polygon?: [number, number][]
}
export interface DriverMsg {
  type: 'advisory' | 'clear'
  ts: number
  km: number
  visibility_m: number
  speak?: boolean
  zone_id?: string
  distance_m?: number
  eta_s?: number
  advised_kmh?: number
  current_kmh?: number
  lang?: 'en' | 'hi'
  text?: string
  inside?: boolean
  audio_url?: string
}
export interface FeedHandlers {
  cars?: (ev: CarsEvent) => void
  pipeline?: (ev: PipelinePing) => void
  state?: (s: ScenarioState) => void
  zone?: (z: ZoneMsg) => void
  driver?: (d: DriverMsg) => void
  reset?: () => void
  status?: (s: ConnectionStatus) => void
}

export function feedSource(): FeedSource {
  if (eventsConfigured()) return 'aws'
  if (import.meta.env.VITE_LOCAL_FEED) return 'local'
  return 'none'
}

/** Amplify's AppSync Events client delivers `{ id, type: 'data', event }`; the local feed sends the
 * message itself. Return the message either way (parsing it if it is still a JSON string). */
export function unwrap(data: unknown): unknown {
  const msg = typeof data === 'string' ? JSON.parse(data) : data
  if (typeof msg === 'object' && msg !== null && 'event' in msg) {
    const ev = (msg as { event: unknown }).event
    return typeof ev === 'string' ? JSON.parse(ev) : ev
  }
  return msg
}

/** Route one message from either transport to the right handler. */
export function dispatch(data: unknown, h: FeedHandlers) {
  if (typeof data !== 'object' || data === null) return
  const d = data as { type?: string }
  switch (d.type) {
    case 'cars':
      if (Array.isArray((d as CarsEvent).cars)) h.cars?.(d as CarsEvent)
      return
    case 'pipeline':
      return h.pipeline?.(d as PipelinePing)
    case 'state':
      return h.state?.(d as unknown as ScenarioState)
    case 'zone_open':
    case 'zone_clear':
      return h.zone?.(d as ZoneMsg)
    case 'advisory':
    case 'clear':
      return h.driver?.(d as DriverMsg)
    case 'reset':
      return h.reset?.()
  }
}

const CHANNELS = ['/fcs/cars', '/fcs/pipeline', '/fcs/hazards', '/fcs/driver']

export function subscribeFeed(h: FeedHandlers): () => void {
  const source = feedSource()
  const route = (d: unknown) => {
    try {
      dispatch(unwrap(d), h)
    } catch {
      /* ignore a malformed message */
    }
  }
  if (source === 'aws') {
    const offs = CHANNELS.map((ch, i) => connectChannel(ch, route, i === 0 ? h.status : undefined))
    return () => offs.forEach((off) => off())
  }
  if (source === 'local') {
    h.status?.('connecting')
    const es = new EventSource(import.meta.env.VITE_LOCAL_FEED as string) // reconnects on its own
    es.onopen = () => h.status?.('live')
    es.onmessage = (m) => route(m.data)
    es.onerror = () => h.status?.('retrying')
    return () => {
      es.close()
      h.status?.('closed')
    }
  }
  return () => {}
}

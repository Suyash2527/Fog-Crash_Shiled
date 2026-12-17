// Where live cars come from: AppSync Events (deployed) or the local SSE simulator (no AWS).
import { connectChannel, eventsConfigured, type ConnectionStatus } from './events'

export type FeedSource = 'aws' | 'local' | 'none'

export function feedSource(): FeedSource {
  if (eventsConfigured()) return 'aws'
  if (import.meta.env.VITE_LOCAL_FEED) return 'local'
  return 'none'
}

export function subscribeCars(onData: (d: unknown) => void, onStatus: (s: ConnectionStatus) => void): () => void {
  const source = feedSource()
  if (source === 'aws') return connectChannel('/fcs/cars', onData, onStatus)
  if (source === 'local') {
    onStatus('connecting')
    const es = new EventSource(import.meta.env.VITE_LOCAL_FEED as string) // reconnects on its own
    es.onmessage = (m) => {
      onStatus('live')
      onData(JSON.parse(m.data))
    }
    es.onerror = () => onStatus('retrying')
    return () => {
      es.close()
      onStatus('closed')
    }
  }
  return () => {}
}

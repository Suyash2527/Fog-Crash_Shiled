// Scenario controls. Locally they hit the simulator's HTTP API; on AWS the control Lambda's
// Function URL takes the same verbs and needs the demo token (kept in this browser only).
import { feedSource, type ScenarioState } from './feed'

export type Verb = 'start' | 'pause' | 'resume' | 'reset' | 'fog' | 'speed' | 'lang'
const TOKEN_KEY = 'fcs-demo-token'

export function controlBase(): string | null {
  const src = feedSource()
  if (src === 'local') return (import.meta.env.VITE_LOCAL_FEED as string).replace(/\/events\/?$/, '')
  if (src === 'aws' && import.meta.env.VITE_CONTROL_URL) return (import.meta.env.VITE_CONTROL_URL as string).replace(/\/$/, '')
  return null
}

export const demoToken = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? '',
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t.trim()),
  needed: () => feedSource() === 'aws',
}

export async function control(verb: Verb, body?: object): Promise<ScenarioState> {
  const base = controlBase()
  if (!base) throw new Error('No control endpoint configured')
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (demoToken.needed()) headers['x-demo-token'] = demoToken.get()
  const res = await fetch(`${base}/${verb}`, { method: 'POST', headers, body: JSON.stringify(body ?? {}) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`)
  return json as ScenarioState
}

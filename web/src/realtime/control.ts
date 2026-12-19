// Scenario controls. Locally they hit the simulator's HTTP API; on AWS the control Lambda's
// Function URL takes the same verbs and needs the demo token (kept in this browser only).
import { feedSource, type ScenarioState } from './feed'

/** What the AWS scenario looks like before any state arrives (matches backend/fcs/config.py). */
export const DEFAULT_STATE: ScenarioState = {
  status: 'IDLE',
  elapsed_s: 0,
  duration_s: 600,
  trigger_at_s: 180,
  trigger_stop_s: 240,
  speed: 1,
  fog: { km_from: 120, km_to: 135, visibility_m: 40 },
}

/** The AWS control API answers with only the fields a verb changed ({ status } or { fog });
 * the local simulator answers with the whole state. Fold either into a complete state. */
export function mergeState(prev: ScenarioState | null, r: Partial<ScenarioState>): ScenarioState {
  const base = prev ?? DEFAULT_STATE
  const next = { ...base, ...r, fog: { ...base.fog, ...(r.fog ?? {}) } }
  if (r.status === 'RUNNING' && base.status !== 'RUNNING' && base.status !== 'PAUSED' && r.elapsed_s === undefined) next.elapsed_s = 0
  // AWS answers reset with { status: 'STOPPED' } and no clock: the scenario is back at the start.
  if ((r.status === 'STOPPED' || r.status === 'IDLE') && r.elapsed_s === undefined) next.elapsed_s = 0
  return next
}

export type Verb = 'start' | 'pause' | 'resume' | 'reset' | 'fog' | 'speed' | 'lang'
const TOKEN_KEY = 'fcs-demo-token'

export function controlBase(): string | null {
  const src = feedSource()
  if (src === 'local') return (import.meta.env.VITE_LOCAL_FEED as string).replace(/\/events\/?$/, '')
  if (src === 'aws' && import.meta.env.VITE_CONTROL_URL) return (import.meta.env.VITE_CONTROL_URL as string).replace(/\/$/, '')
  return null
}

/** A pasted token often brings spaces, quotes or Markdown backticks with it; drop them. */
export function cleanToken(t: string): string {
  return t.trim().replace(/^[`'"]+|[`'"]+$/g, '').trim()
}

export const demoToken = {
  get: () => cleanToken(localStorage.getItem(TOKEN_KEY) ?? ''),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, cleanToken(t)),
  needed: () => feedSource() === 'aws',
}

export async function control(verb: Verb, body?: object): Promise<Partial<ScenarioState>> {
  const base = controlBase()
  if (!base) throw new Error('No control endpoint configured')
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (demoToken.needed()) headers['x-demo-token'] = demoToken.get()
  const res = await fetch(`${base}/${verb}`, { method: 'POST', headers, body: JSON.stringify(body ?? {}) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`)
  return json as Partial<ScenarioState>
}

/** The AWS control Lambda stores the scenario flat (fog_from, fog_to, fog_vis as strings). */
export function parseStoredState(r: Record<string, unknown>): Partial<ScenarioState> {
  const out: Partial<ScenarioState> = {}
  if (typeof r.status === 'string') out.status = r.status as ScenarioState['status']
  const from = Number(r.fog_from), to = Number(r.fog_to), vis = Number(r.fog_vis)
  if (r.fog_vis !== undefined && Number.isFinite(from) && Number.isFinite(to) && Number.isFinite(vis)) out.fog = { km_from: from, km_to: to, visibility_m: vis }
  return out
}

/** Read the stored scenario (AWS only, needs the demo token). Null when it can't be read. */
export async function fetchStoredState(): Promise<Partial<ScenarioState> | null> {
  const base = controlBase()
  if (!base || feedSource() !== 'aws' || !demoToken.get()) return null
  try {
    const res = await fetch(`${base}/state`, { headers: { 'x-demo-token': demoToken.get() } })
    return res.ok ? parseStoredState(await res.json()) : null
  } catch {
    return null
  }
}

// Control room: the live map, scenario controls, danger zones, what the test driver hears, and
// the AWS pipeline as it fires. Styled as a night control room; see docs/PLAN.md, Phase 4.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { MapView, type MapApi } from '../map/MapView'
import { isCarsEvent } from '../map/layers/cars'
import type { ConnectionStatus } from '../realtime/events'
import { control, controlBase, demoToken, type Verb } from '../realtime/control'
import { feedSource, subscribeFeed, type DriverMsg, type ScenarioState, type ZoneMsg } from '../realtime/feed'
import { clock, summarise, type Stats } from '../ui/stats'

declare global {
  interface Window {
    __fcsPush?: (data: unknown) => void
  }
}

const SOURCE_LABEL = { aws: 'AWS', local: 'Local simulator', none: 'No feed' } as const
const STAGES = ['simulator', 'kinesis', 'detector', 'geofence', 'forecast'] as const
const STAGE_LABEL: Record<(typeof STAGES)[number], string> = {
  simulator: 'Simulator',
  kinesis: 'Kinesis',
  detector: 'Detector',
  geofence: 'Geofences',
  forecast: 'Forecast',
}
type FeedItem = { id: string; ts: number; text: string; tone: 'hazard' | 'clear' | 'sodium' }

export function ControlRoom() {
  const api = useRef<MapApi | null>(null)
  const source = feedSource()
  const [status, setStatus] = useState<ConnectionStatus>(source === 'none' ? 'closed' : 'connecting')
  const [stats, setStats] = useState<Stats | null>(null)
  const [scn, setScn] = useState<ScenarioState | null>(null)
  const [zones, setZones] = useState<Map<string, ZoneMsg>>(new Map())
  const [driver, setDriver] = useState<DriverMsg | null>(null)
  const [log, setLog] = useState<FeedItem[]>([])
  const [pulse, setPulse] = useState<Record<string, number>>({})
  const [err, setErr] = useState<string | null>(null)

  const addLog = (item: FeedItem) => setLog((l) => [item, ...l].slice(0, 30))

  const onCars = useCallback((data: unknown) => {
    if (!isCarsEvent(data)) return
    api.current?.push(data)
    setStats(summarise(data.ts, data.cars))
  }, [])

  useEffect(() => {
    if (import.meta.env.DEV) window.__fcsPush = onCars // lets tests drive the map without a feed
    return subscribeFeed({
      status: setStatus,
      cars: onCars,
      state: (s) => {
        setScn(s)
        api.current?.setFog(s.fog)
      },
      pipeline: (p) => setPulse((x) => ({ ...x, [p.stage]: Date.now() })),
      zone: (z) => {
        api.current?.zone(z)
        setZones((m) => {
          const next = new Map(m)
          if (z.type === 'zone_open') next.set(z.zone_id, z)
          else next.delete(z.zone_id)
          return next
        })
        addLog({
          id: `${z.type}-${z.zone_id}-${z.ts}`,
          ts: z.ts,
          tone: z.type === 'zone_open' ? 'hazard' : 'clear',
          text: z.type === 'zone_open'
            ? `Danger zone ${z.zone_id} opened at km ${z.km.toFixed(1)} (traffic ${z.speed_kmh.toFixed(0)} km/h, visibility ${z.visibility_m} m)`
            : `Danger zone ${z.zone_id} cleared`,
        })
      },
      driver: (d) => {
        setDriver(d)
        if (d.type === 'advisory' && d.speak && d.text) addLog({ id: `drv-${d.ts}`, ts: d.ts, tone: 'sodium', text: `Driver hears: "${d.text}"` })
      },
      reset: () => {
        api.current?.clear()
        setZones(new Map())
        setDriver(null)
        setLog([])
      },
    })
  }, [onCars])

  const run = async (verb: Verb, body?: object) => {
    setErr(null)
    try {
      setScn(await control(verb, body))
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const live = status === 'live'
  const canControl = controlBase() !== null
  const now = Date.now()

  return (
    <div className="relative h-full w-full overflow-hidden bg-ink text-text">
      <MapView onReady={(a) => (api.current = a)} />

      <header className="absolute inset-x-0 top-0 flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line bg-ink/90 px-4 py-3">
        <h1 className="font-display text-base font-extrabold">Fog Crash Shield</h1>
        <span className="hidden text-sm text-muted md:inline">Yamuna Expressway · Greater Noida to Agra</span>
        <span className="ml-auto flex items-center gap-2 text-sm text-muted" aria-live="polite">
          <span className={`inline-block h-2 w-2 rounded-full ${live ? 'bg-clear' : 'bg-muted'}`} />
          {live ? 'Live' : status === 'retrying' ? 'Reconnecting' : 'Waiting'} · {SOURCE_LABEL[source]}
        </span>
        <span className="num text-base" title="Scenario clock">{scn ? clock(scn.elapsed_s) : '--:--'}</span>
        <nav className="flex gap-4 text-sm">
          <Link to="/story" className="text-muted transition-colors hover:text-text">Story</Link>
          <Link to="/drive" className="text-sodium underline-offset-4 hover:underline">Driver screen</Link>
        </nav>
      </header>

      <aside className="absolute inset-x-3 bottom-3 flex max-h-[45svh] flex-col gap-2 overflow-y-auto md:inset-x-auto md:right-3 md:top-16 md:max-h-none md:w-[320px]">
        <Box title="Scenario">
          {canControl ? (
            <div className="space-y-3 p-3">
              <div className="flex flex-wrap gap-2">
                {scn?.status === 'RUNNING' && <Btn onClick={() => run('pause')}>Pause</Btn>}
                {scn?.status === 'PAUSED' && <Btn onClick={() => run('resume')}>Resume</Btn>}
                {(!scn || scn.status === 'IDLE' || scn.status === 'FINISHED' || scn.status === 'STOPPED') && (
                  <Btn primary onClick={() => run('start')}>Start</Btn>
                )}
                <Btn onClick={() => run('reset')}>Reset</Btn>
              </div>
              <label className="flex items-center justify-between gap-2 text-sm text-muted">
                Fog visibility
                <select
                  className="rounded-sm border border-line bg-ink px-2 py-1 text-text"
                  value={scn?.fog.visibility_m ?? 40}
                  onChange={(e) => scn && run('fog', { ...scn.fog, visibility_m: Number(e.target.value) })}
                >
                  {[20, 40, 80, 150, 300].map((v) => <option key={v} value={v}>{v} m</option>)}
                </select>
              </label>
              {source === 'local' && (
                <label className="flex items-center justify-between gap-2 text-sm text-muted">
                  Speed
                  <select className="rounded-sm border border-line bg-ink px-2 py-1 text-text" value={scn?.speed ?? 1} onChange={(e) => run('speed', { x: Number(e.target.value) })}>
                    {[1, 2, 5, 10].map((v) => <option key={v} value={v}>{v}×</option>)}
                  </select>
                </label>
              )}
              <label className="flex items-center justify-between gap-2 text-sm text-muted">
                Driver language
                <select className="rounded-sm border border-line bg-ink px-2 py-1 text-text" value={scn?.lang ?? 'en'} onChange={(e) => run('lang', { lang: e.target.value })}>
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                </select>
              </label>
              {demoToken.needed() && <TokenField />}
              <div className="num text-sm text-muted">
                {scn ? `${scn.status} · ${clock(scn.elapsed_s)} / ${clock(scn.duration_s)} · truck brakes at ${clock(scn.trigger_at_s)}` : 'No state yet'}
              </div>
              {err && <div className="text-sm text-hazard">{err}</div>}
            </div>
          ) : (
            <p className="p-3 text-sm text-muted">No control endpoint. Run the local simulator or deploy the stack.</p>
          )}
        </Box>

        <Box title={`Danger zones (${zones.size})`}>
          {zones.size === 0 ? (
            <p className="p-3 text-sm text-muted">None. The detector opens one when traffic in a 500 m segment drops below 30 km/h.</p>
          ) : (
            [...zones.values()].map((z) => (
              <button key={z.zone_id} type="button" onClick={() => api.current?.flyToKm(z.km)} className="flex w-full items-center justify-between border-t border-line px-3 py-2 text-left transition-colors first:border-t-0 hover:bg-line/50">
                <span className="text-sm text-hazard">{z.zone_id}</span>
                <span className="num text-sm text-muted">km {z.km_lo.toFixed(1)}–{z.km_hi.toFixed(1)} · {z.speed_kmh.toFixed(0)} km/h</span>
              </button>
            ))
          )}
        </Box>

        <Box title="Test driver">
          <div className="p-3 text-sm">
            {stats?.driver ? (
              <button type="button" className="num mb-1 text-sm text-muted hover:text-text" onClick={() => api.current?.follow('driver')}>
                km {stats.driver.km.toFixed(2)} · {stats.driver.speed_kmh.toFixed(0)} km/h · visibility {stats.driver.visibility_m} m (follow)
              </button>
            ) : null}
            {driver?.type === 'advisory' ? (
              <p className={driver.inside ? 'text-hazard' : 'text-sodium'}>{driver.text}</p>
            ) : (
              <p className="text-clear">No warning. Road ahead is clear.</p>
            )}
          </div>
        </Box>

        <Box title="Pipeline">
          <ol className="num grid grid-cols-1 p-3 text-sm">
            {STAGES.map((s, i) => {
              const hot = pulse[s] && now - pulse[s] < 1500
              return (
                <li key={s} className="flex items-center gap-3 py-1">
                  <span className="w-6 text-muted">{String(i + 1).padStart(2, '0')}</span>
                  <span className={`h-px flex-1 origin-left transition-transform duration-300 ${hot ? 'scale-x-100 bg-sodium' : 'scale-x-50 bg-line'}`} />
                  <span className={hot ? 'text-sodium' : 'text-muted'}>{STAGE_LABEL[s]}</span>
                </li>
              )
            })}
          </ol>
        </Box>

        <Box title="Events">
          <ol className="max-h-56 overflow-y-auto text-sm">
            {log.length === 0 && <li className="p-3 text-muted">Nothing yet.</li>}
            {log.map((l) => (
              <motion.li
                key={l.id}
                className="border-t border-line px-3 py-2 first:border-t-0"
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
              >
                <span className={l.tone === 'hazard' ? 'text-hazard' : l.tone === 'clear' ? 'text-clear' : 'text-sodium'}>{l.text}</span>
              </motion.li>
            ))}
          </ol>
        </Box>

        <Box title="Traffic">
          <div className="num grid grid-cols-2 gap-2 p-3 text-sm">
            <span className="text-muted">To Noida</span><span>{stats ? `${stats.north.mean.toFixed(0)} km/h` : '–'}</span>
            <span className="text-muted">To Agra</span><span>{stats ? `${stats.south.mean.toFixed(0)} km/h` : '–'}</span>
            <span className="text-muted">Stopped</span><span className={stats?.stopped ? 'text-hazard' : ''}>{stats?.stopped ?? '–'}</span>
            <span className="text-muted">Queue</span><span>{stats?.queue ? `km ${stats.queue.from.toFixed(2)}–${stats.queue.to.toFixed(2)}` : 'none'}</span>
          </div>
        </Box>
      </aside>

      {source === 'none' && !stats && (
        <div className="absolute left-4 top-24 w-[min(440px,calc(100vw-32px))] rounded border border-line bg-asphalt p-6 text-base leading-relaxed text-muted md:left-8">
          <h2 className="mb-3 text-xl text-text">No live feed yet.</h2>
          Start the local simulator with <code className="num text-sodium">python -m functions.simulator.serve</code> and set{' '}
          <code className="num text-sodium">VITE_LOCAL_FEED=http://localhost:8787/events</code> in <code className="num">web/.env.local</code>, or deploy to AWS.
        </div>
      )}
    </div>
  )
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded border border-line bg-asphalt/95">
      <h2 className="num border-b border-line px-3 py-2 text-sm font-normal tracking-normal text-muted">{title}</h2>
      {children}
    </section>
  )
}

function Btn({ children, onClick, primary }: { children: ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-sm px-3 py-1 text-sm transition-colors ${primary ? 'bg-sodium font-medium text-ink hover:brightness-110' : 'border border-line text-text hover:bg-line'}`}
    >
      {children}
    </button>
  )
}

function TokenField() {
  const [v, setV] = useState(demoToken.get())
  return (
    <label className="flex items-center justify-between gap-2 text-sm text-muted">
      Demo token
      <input
        type="password"
        value={v}
        onChange={(e) => {
          setV(e.target.value)
          demoToken.set(e.target.value)
        }}
        className="w-36 rounded-sm border border-line bg-ink px-2 py-1 text-text"
      />
    </label>
  )
}

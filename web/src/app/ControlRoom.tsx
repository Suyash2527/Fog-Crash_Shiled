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

  const firstZone = [...zones.values()].sort((a, b) => a.speed_kmh - b.speed_kmh)[0]
  const vis = scn?.fog.visibility_m
  const advising = driver?.type === 'advisory'

  return (
    <div className="cr relative h-full w-full overflow-hidden bg-ink text-text">
      <MapView onReady={(a) => (api.current = a)} />
      <div className="cr-vignette pointer-events-none absolute inset-0" aria-hidden="true" />

      <header className="absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-ink/95 px-4 py-3 md:gap-x-6 md:px-6">
        <h1 className="font-display text-base font-extrabold md:text-xl">Fog Crash Shield</h1>
        <span className="hidden text-base text-muted lg:inline">Control room · Yamuna Expressway, Greater Noida to Agra</span>
        <span className="ml-auto flex items-center gap-2 text-base text-muted" aria-live="polite">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${live ? 'cr-live bg-clear' : 'bg-muted'}`} />
          <span className="hidden sm:inline">{live ? 'Live' : status === 'retrying' ? 'Reconnecting' : 'Waiting'} · {SOURCE_LABEL[source]}</span>
        </span>
        <nav className="flex gap-4 text-sm md:gap-5 md:text-base">
          <Link to="/story" className="text-muted transition-colors hover:text-text">Story</Link>
          <Link to="/drive" className="text-sodium underline-offset-4 hover:underline">Driver screen</Link>
        </nav>
      </header>

      {/* At a glance: the four numbers an operator checks first, readable from across the room. */}
      <div className="cr-glance absolute left-3 right-3 top-[52px] z-10 grid grid-cols-4 border border-line bg-ink/92 md:left-6 md:right-[352px] lg:right-[452px] md:top-[76px] md:grid-cols-4">
        <Glance label="Danger zones" tone={zones.size ? 'hazard' : 'clear'} value={String(zones.size)} sub={zones.size ? 'open now' : 'road clear'} />
        <Glance label="Visibility" tone={vis !== undefined && vis <= 50 ? 'sodium' : undefined} value={vis !== undefined ? String(vis) : '–'} unit="m" sub={scn ? `fog km ${scn.fog.km_from}–${scn.fog.km_to}` : 'no state'} />
        <Glance label="Cars stopped" tone={stats?.stopped ? 'hazard' : undefined} value={stats ? String(stats.stopped) : '–'} sub={stats?.queue ? `queue km ${stats.queue.from.toFixed(1)}–${stats.queue.to.toFixed(1)}` : 'no queue'} />
        <Glance label="Scenario" value={scn ? clock(scn.elapsed_s) : '--:--'} sub={scn ? scn.status.toLowerCase() : 'not started'} />
      </div>

      {firstZone && (
        <motion.button
          type="button"
          onClick={() => api.current?.flyToKm(firstZone.km)}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          className="cr-alert absolute left-3 right-3 top-[128px] z-10 flex flex-wrap items-baseline gap-x-4 gap-y-1 border border-hazard bg-ink/95 px-3 py-2 text-left md:left-6 md:right-[352px] lg:right-[452px] md:top-[180px] lg:top-[224px] md:px-4"
        >
          <span className="num text-base text-hazard">Danger zone {firstZone.zone_id}</span>
          <span className="font-display text-base font-extrabold md:text-xl lg:text-[28px]">
            Traffic at {firstZone.speed_kmh.toFixed(0)} km/h, km {firstZone.km_lo.toFixed(1)} to {firstZone.km_hi.toFixed(1)}
          </span>
          <span className="num ml-auto hidden text-sm text-muted md:inline">visibility {firstZone.visibility_m} m · show on map</span>
        </motion.button>
      )}

      <aside className="cr-side absolute inset-x-3 bottom-3 z-10 flex max-h-[40svh] flex-col gap-3 overflow-y-auto md:inset-x-auto md:bottom-6 md:right-6 md:top-[76px] md:max-h-none md:w-[320px] lg:w-[420px]">
        <Box title="Test driver hears">
          <div className="p-4">
            {advising ? (
              <>
                <p className={`text-xl leading-snug ${driver.inside ? 'text-hazard' : 'text-sodium'}`}>{driver.text}</p>
                {driver.advised_kmh !== undefined && (
                  <p className="num mt-3 flex items-baseline gap-2">
                    <span className="text-[56px] font-semibold leading-none">{driver.advised_kmh}</span>
                    <span className="text-base text-muted">km/h advised{driver.distance_m !== undefined ? ` · stop ${Math.round(driver.distance_m)} m ahead` : ''}</span>
                  </p>
                )}
              </>
            ) : (
              <p className="text-xl text-clear">No warning. Road ahead is clear.</p>
            )}
            {stats?.driver ? (
              <button type="button" className="num mt-3 text-base text-muted underline-offset-4 hover:text-text hover:underline" onClick={() => api.current?.follow('driver')}>
                km {stats.driver.km.toFixed(2)} · {stats.driver.speed_kmh.toFixed(0)} km/h · follow on map
              </button>
            ) : null}
          </div>
        </Box>

        <Box title="Scenario">
          {canControl ? (
            <div className="space-y-4 p-4">
              <div className="flex flex-wrap gap-2">
                {scn?.status === 'RUNNING' && <Btn onClick={() => run('pause')}>Pause</Btn>}
                {scn?.status === 'PAUSED' && <Btn onClick={() => run('resume')}>Resume</Btn>}
                {(!scn || scn.status === 'IDLE' || scn.status === 'FINISHED' || scn.status === 'STOPPED') && (
                  <Btn primary onClick={() => run('start')}>Start scenario</Btn>
                )}
                <Btn onClick={() => run('reset')}>Reset</Btn>
              </div>
              <Field label="Fog visibility">
                <select className={SELECT} value={scn?.fog.visibility_m ?? 40} onChange={(e) => scn && run('fog', { ...scn.fog, visibility_m: Number(e.target.value) })}>
                  {[20, 40, 80, 150, 300].map((v) => <option key={v} value={v}>{v} m</option>)}
                </select>
              </Field>
              {source === 'local' && (
                <Field label="Speed">
                  <select className={SELECT} value={scn?.speed ?? 1} onChange={(e) => run('speed', { x: Number(e.target.value) })}>
                    {[1, 2, 5, 10].map((v) => <option key={v} value={v}>{v}×</option>)}
                  </select>
                </Field>
              )}
              <Field label="Driver language">
                <select className={SELECT} value={scn?.lang ?? 'en'} onChange={(e) => run('lang', { lang: e.target.value })}>
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                </select>
              </Field>
              {demoToken.needed() && <TokenField />}
              <div className="num text-sm text-muted">
                {scn ? `${scn.status} · ${clock(scn.elapsed_s)} / ${clock(scn.duration_s)}` : 'No state yet'}
              </div>
              {err && <div className="text-base text-hazard">{err}</div>}
            </div>
          ) : (
            <p className="p-4 text-base text-muted">No control endpoint. Run the local simulator or deploy the stack.</p>
          )}
        </Box>

        {zones.size > 1 && (
          <Box title={`All danger zones (${zones.size})`}>
            {[...zones.values()].map((z) => (
              <button key={z.zone_id} type="button" onClick={() => api.current?.flyToKm(z.km)} className="flex w-full items-center justify-between border-t border-line px-4 py-3 text-left transition-colors first:border-t-0 hover:bg-line/50">
                <span className="text-base text-hazard">{z.zone_id}</span>
                <span className="num text-base text-muted">km {z.km_lo.toFixed(1)}–{z.km_hi.toFixed(1)} · {z.speed_kmh.toFixed(0)} km/h</span>
              </button>
            ))}
          </Box>
        )}

        <Box title="AWS pipeline">
          <ol className="num grid grid-cols-1 px-4 py-3 text-base">
            {STAGES.map((s, i) => {
              const hot = pulse[s] && now - pulse[s] < 1500
              return (
                <li key={s} className="flex items-center gap-3 py-1.5">
                  <span className="w-7 text-sm text-muted">{String(i + 1).padStart(2, '0')}</span>
                  <span className={`h-px flex-1 origin-left transition-transform duration-300 ${hot ? 'scale-x-100 bg-sodium' : 'scale-x-50 bg-line'}`} />
                  <span className={hot ? 'text-sodium' : 'text-muted'}>{STAGE_LABEL[s]}</span>
                </li>
              )
            })}
          </ol>
        </Box>

        <Box title="Traffic">
          <div className="num grid grid-cols-2 gap-x-4 gap-y-2 p-4 text-base">
            <span className="text-muted">To Noida</span><span className="text-xl">{stats ? `${stats.north.mean.toFixed(0)} km/h` : '–'}</span>
            <span className="text-muted">To Agra</span><span className="text-xl">{stats ? `${stats.south.mean.toFixed(0)} km/h` : '–'}</span>
          </div>
        </Box>

        <Box title="Events">
          <ol className="max-h-64 overflow-y-auto text-base">
            {log.length === 0 && <li className="p-4 text-muted">Nothing yet.</li>}
            {log.map((l) => (
              <motion.li
                key={l.id}
                className="border-t border-line px-4 py-3 leading-snug first:border-t-0"
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
              >
                <span className="num mr-2 text-sm text-muted">{new Date(l.ts * (l.ts < 1e12 ? 1000 : 1)).toLocaleTimeString('en-IN', { hour12: false })}</span>
                <span className={l.tone === 'hazard' ? 'text-hazard' : l.tone === 'clear' ? 'text-clear' : 'text-sodium'}>{l.text}</span>
              </motion.li>
            ))}
          </ol>
        </Box>
      </aside>

      {source === 'none' && !stats && (
        <div className="absolute left-4 top-[128px] z-10 w-[min(480px,calc(100vw-32px))] rounded border border-line bg-asphalt p-6 text-base leading-relaxed text-muted md:left-6 md:top-[180px] lg:top-[224px]">
          <h2 className="mb-3 text-2xl text-text">No live feed yet.</h2>
          Start the local simulator with <code className="num text-sodium">python -m functions.simulator.serve</code> and set{' '}
          <code className="num text-sodium">VITE_LOCAL_FEED=http://localhost:8787/events</code> in <code className="num">web/.env.local</code>, or deploy to AWS.
        </div>
      )}
    </div>
  )
}

const SELECT = 'rounded-sm border border-line bg-ink px-3 py-2 text-base text-text'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex items-center justify-between gap-3 text-base text-muted">{label}{children}</label>
}

function Glance({ label, value, unit, sub, tone }: { label: string; value: string; unit?: string; sub: string; tone?: 'hazard' | 'clear' | 'sodium' }) {
  const color = tone === 'hazard' ? 'text-hazard' : tone === 'clear' ? 'text-clear' : tone === 'sodium' ? 'text-sodium' : 'text-text'
  return (
    <div className="cr-glance__cell min-w-0 border-line px-2 py-2 md:px-3 md:py-3 lg:px-5">
      <div className="truncate text-sm text-muted">{label}</div>
      <div className={`num mt-1 flex items-baseline gap-1 text-[24px] font-semibold leading-none md:gap-1.5 lg:text-[56px] ${color}`}>
        {value}
        {unit && <span className="text-sm font-normal text-muted md:text-base">{unit}</span>}
      </div>
      <div className="num mt-2 hidden truncate text-sm text-muted lg:block">{sub}</div>
    </div>
  )
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded border border-line bg-asphalt/95">
      <h2 className="num border-b border-line px-4 py-2.5 text-sm font-normal tracking-normal text-muted">{title}</h2>
      {children}
    </section>
  )
}

function Btn({ children, onClick, primary }: { children: ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-sm px-4 py-2 text-base transition-colors ${primary ? 'bg-sodium font-medium text-ink hover:brightness-110' : 'border border-line text-text hover:bg-line'}`}
    >
      {children}
    </button>
  )
}

function TokenField() {
  const [v, setV] = useState(demoToken.get())
  return (
    <label className="flex items-center justify-between gap-3 text-base text-muted">
      Demo token
      <input
        type="password"
        value={v}
        onChange={(e) => {
          setV(e.target.value)
          demoToken.set(e.target.value)
        }}
        className="w-40 rounded-sm border border-line bg-ink px-3 py-2 text-base text-text"
      />
    </label>
  )
}

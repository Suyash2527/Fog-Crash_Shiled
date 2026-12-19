// Control room: the live map, scenario controls, danger zones, what the test driver hears, and
// the AWS pipeline as it fires. See docs/PLAN.md, Phase 4.
// Layout follows control-room practice (FHWA TMC human-factors guidelines, EEMUA 201, ABB operator
// graphics): fixed zones that never overlap the map, the overview and alarms top-left, decision
// numbers shown against their thresholds, red kept for danger only, and every alarm labelled in
// words and shape as well as colour. Notes: docs/UX-REVIEW.md.
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { AlertItem, NumberStat, Pill } from '../ui/Primitives'
import { useBlurRise } from '../ui/useBlurRise'
import type { MapApi } from '../map/MapView'
import { isCarsEvent, type CarsEvent } from '../map/layers/cars'
import type { ConnectionStatus } from '../realtime/events'
import { control, controlBase, demoToken, fetchStoredState, mergeState, type Verb } from '../realtime/control'
import { feedSource, subscribeFeed, type DriverMsg, type ScenarioState, type ZoneMsg } from '../realtime/feed'
import { clock, summarise, type Stats } from '../ui/stats'
import { SiteNav } from '../ui/SiteNav'

declare global {
  interface Window {
    __fcsPush?: (data: unknown) => void
  }
}

const SOURCE_LABEL = { aws: 'AWS', local: 'Local simulator', none: 'No feed' } as const
const MapView = lazy(() => import('../map/MapView').then(m => ({ default: m.MapView })))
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
  const rise = useBlurRise()
  const api = useRef<MapApi | null>(null)
  const latestCars = useRef<CarsEvent | null>(null)
  const pendingKm = useRef<number | null>(null)
  const source = feedSource()
  const [status, setStatus] = useState<ConnectionStatus>(source === 'none' ? 'closed' : 'connecting')
  const [stats, setStats] = useState<Stats | null>(null)
  const [scn, setScn] = useState<ScenarioState | null>(null)
  const [zones, setZones] = useState<Map<string, ZoneMsg>>(new Map())
  const [driver, setDriver] = useState<DriverMsg | null>(null)
  const [log, setLog] = useState<FeedItem[]>([])
  const [pulse, setPulse] = useState<Record<string, number>>({})
  const [err, setErr] = useState<string | null>(null)
  // Display only: the last two minutes of mean speed towards Noida, for the trend line.
  const [trend, setTrend] = useState<number[]>([])

  // A reconnecting feed can replay an event; keep each id once.
  const addLog = (item: FeedItem) => setLog((l) => (l.some((x) => x.id === item.id) ? l : [item, ...l].slice(0, 30)))

  const onCars = useCallback((data: unknown) => {
    if (!isCarsEvent(data)) return
    latestCars.current = data
    api.current?.push(data)
    const st = summarise(data.ts, data.cars)
    setStats(st)
    setTrend((t) => [...t, st.north.mean].slice(-120))
  }, [])

  // On AWS the feed sends no scenario state, so read the stored fog once (presenters have the token).
  useEffect(() => {
    let gone = false
    fetchStoredState().then((r) => {
      if (gone || !r) return
      setScn((prev) => {
        const next = mergeState(prev, prev ? { fog: r.fog } : r)
        if (r.fog) api.current?.setFog(next.fog)
        return next
      })
    })
    return () => { gone = true }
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
        // Zones report the visibility they were opened in: keep the fog tile in step with the road.
        if (z.visibility_m) setScn((prev) => (prev && prev.fog.visibility_m !== z.visibility_m ? mergeState(prev, { fog: { ...prev.fog, visibility_m: z.visibility_m } }) : prev))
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
        latestCars.current = null
        api.current?.clear()
        setZones(new Map())
        setDriver(null)
        setLog([])
        setTrend([])
      },
    })
  }, [onCars])

  // On AWS nothing streams the scenario clock, so count it here while the run is going.
  const ticking = source === 'aws' && scn?.status === 'RUNNING'
  useEffect(() => {
    if (!ticking) return
    const id = setInterval(() => setScn((s) => (s && s.status === 'RUNNING' ? { ...s, elapsed_s: Math.min(s.duration_s, s.elapsed_s + s.speed) } : s)), 1000)
    return () => clearInterval(id)
  }, [ticking])

  const run = async (verb: Verb, body?: object) => {
    setErr(null)
    try {
      const r = await control(verb, body)
      setScn((prev) => mergeState(prev, r))
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const live = status === 'live'
  const canControl = controlBase() !== null
  const now = Date.now()

  const open = [...zones.values()].sort((a, b) => a.speed_kmh - b.speed_kmh)
  const vis = scn?.fog.visibility_m
  const advising = driver?.type === 'advisory'
  const running = scn?.status === 'RUNNING'

  return (
    <div className="cr h-full w-full overflow-y-auto bg-ink text-text lg:overflow-hidden">
      <a href="#cr-alerts" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:bg-sodium focus:px-3 focus:py-2 focus:text-ink">Skip to alerts</a>
      <main className="cr-grid" aria-label="Highway control room">
        {/* 1 · header: identity, connection, clock, pages */}
        <header className="cr-head">
          <div className="cr-brand">
            <svg className="cr-mark" viewBox="0 0 32 40" fill="none" aria-hidden="true"><path d="M8 4 3 36M24 4l5 32M16 4v8m0 8v8m0 8v4" stroke="currentColor" strokeWidth="2" /></svg>
            <div><h1>Fog Crash Shield</h1><p className="cr-route">Yamuna Expressway · Noida → Agra · 165 km</p></div>
          </div>
          <span className="cr-connection" aria-live="polite">
            <i className={live ? 'bg-clear' : status === 'retrying' ? 'bg-sodium' : 'bg-muted'} aria-hidden="true" />
            <span className={live ? 'text-text' : 'text-muted'}>{live ? 'Live' : status === 'retrying' ? 'Reconnecting' : 'Waiting for feed'}</span>
            <span className="text-muted">· {scn?.backend === 'local-aws' ? 'Local AWS emulator' : SOURCE_LABEL[source]}</span>
          </span>
          <div className="cr-clock"><span className="eyebrow">Scenario</span><span className="num" title="Scenario clock" aria-label={`Scenario clock ${scn ? clock(scn.elapsed_s) : 'not started'}`}>
            {scn ? clock(scn.elapsed_s) : '--:--'}
          </span></div>
          <SiteNav className="w-full justify-end sm:w-auto" />
        </header>

        {/* 2 · the four decision numbers, each against its threshold */}
        <section className="cr-kpis grid grid-cols-2 lg:grid-cols-4" aria-label="Road status">
          <Kpi
            label="Danger zones"
            value={live ? String(zones.size) : '–'}
            state={zones.size ? 'hazard' : live ? 'clear' : undefined}
            note={zones.size ? `Stopped traffic inside fog` : live ? 'Road clear. None open.' : 'Waiting for live road data'}
            icon={zones.size ? <IconAlert /> : <IconCheck />}
          />
          <Kpi
            label="Visibility in fog"
            value={vis !== undefined ? String(vis) : '–'}
            unit="m"
            state={vis !== undefined && vis <= 50 ? 'sodium' : undefined}
            note={scn ? `Fog from km ${scn.fog.km_from} to ${scn.fog.km_to}` : 'No scenario state yet'}
            meter={vis !== undefined ? { value: vis, max: 300, mark: 50, markLabel: '50 m: dense fog' } : undefined}
          />
          <Kpi
            label="Cars stopped"
            value={stats ? String(stats.stopped) : '–'}
            state={stats?.stopped ? 'hazard' : undefined}
            note={stats?.queue ? (stats.queue.to - stats.queue.from < 0.05 ? `Queue at km ${stats.queue.from.toFixed(1)}` : `Queue from km ${stats.queue.from.toFixed(1)} to ${stats.queue.to.toFixed(1)}`) : 'No queue'}
          />
          <Kpi
            label="Traffic to Noida"
            value={stats ? stats.north.mean.toFixed(0) : '–'}
            unit="km/h"
            state={stats && stats.north.mean < 30 ? 'hazard' : stats && stats.north.mean < 60 ? 'sodium' : undefined}
            note={stats ? `To Agra ${stats.south.mean.toFixed(0)} km/h` : 'Waiting for cars'}
            trend={trend}
          />
        </section>

        {/* 3 · map, never covered by panels */}
        <section className="cr-map relative" aria-label="Live map">
          <VisibleMap onReady={(a) => {
            api.current = a
            if (scn) a.setFog(scn.fog)
            for (const z of zones.values()) a.zone(z)
            if (latestCars.current) a.push(latestCars.current)
            if (pendingKm.current !== null) { a.flyToKm(pendingKm.current); pendingKm.current = null }
          }} />
          <Legend />
          <div className="map-actions">
            <MapBtn onClick={() => api.current?.overview()}>Whole road</MapBtn>
            {stats?.driver && <MapBtn onClick={() => api.current?.follow('driver')}>Follow test driver</MapBtn>}
          </div>
        </section>

        {/* 4 · right rail: alerts first, then what the driver hears, then the log */}
        <aside className="cr-rail flex flex-col lg:overflow-y-auto" aria-label="Alerts and events">
          <Panel id="cr-alerts" title="Alerts" count={open.length || undefined}>
            <p className="sr-only" aria-live="assertive" aria-atomic="true">{open[0] ? `DANGER. Stopped traffic from km ${open[0].km_lo.toFixed(1)} to ${open[0].km_hi.toFixed(1)}. Traffic ${open[0].speed_kmh.toFixed(0)} km/h. Visibility ${open[0].visibility_m} metres.` : ''}</p>
            {open.length === 0 ? (
              <div className="cr-empty">
                <span className="mt-0.5 text-clear"><IconCheck /></span>
                <p className="text-base leading-relaxed text-muted">
                  <span className="text-text">{live ? 'All clear.' : 'Waiting for feed.'}</span> {live ? 'A danger zone opens when traffic in a 500 m stretch inside fog drops below 30 km/h.' : 'Road conditions are unconfirmed until the feed connects.'}
                </p>
              </div>
            ) : (
              <ol>
                <AnimatePresence initial={false}>
                {open.slice(0, 5).map((z, i) => (
                  <motion.li
                    key={z.zone_id}
                    layout="position"
                    className="cr-alert"
                    {...rise}
                  >
                    <AlertItem lead={i === 0}>
                      <div className="alert-meta">
                        <span className="text-hazard"><IconAlert /></span>
                        <strong>DANGER</strong>
                        <span>{z.dir === 'N' ? 'to Noida' : 'to Agra'}</span>
                        <time>{timeOf(z.ts)}</time>
                      </div>
                      <p className="alert-title">
                        Stopped traffic, km {z.km_lo.toFixed(1)} to {z.km_hi.toFixed(1)}
                      </p>
                      <p className="alert-detail">
                        traffic {z.speed_kmh.toFixed(0)} km/h · visibility {z.visibility_m} m · drivers behind are being warned
                      </p>
                      <Pill onClick={() => {
                        if (api.current) api.current.flyToKm(z.km)
                        else pendingKm.current = z.km
                        if (window.innerWidth < 1024) document.querySelector('.cr-map')?.scrollIntoView({ behavior: 'instant', block: 'center' })
                      }}>
                        Show on map
                      </Pill>
                    </AlertItem>
                  </motion.li>
                ))}
                </AnimatePresence>
                {open.length > 5 && <li className="border-t border-line px-4 py-3 text-sm text-muted">{open.length - 5} more on the map</li>}
              </ol>
            )}
          </Panel>

          <Panel title="Test driver hears">
            <div className="cr-voice" aria-live="polite">
              {advising ? (
                <>
                  <p className={`text-lg leading-snug ${driver.inside ? 'text-hazard' : 'text-sodium'}`}>&ldquo;{driver.text}&rdquo;</p>
                  <div className="cr-facts">
                    <Fact label="advised" value={driver.advised_kmh !== undefined ? `${driver.advised_kmh}` : '–'} unit="km/h" strong />
                    <Fact label="driving at" value={stats?.driver ? stats.driver.speed_kmh.toFixed(0) : '–'} unit="km/h" />
                    <Fact label="stop ahead" value={driver.distance_m !== undefined ? `${Math.round(driver.distance_m)}` : '–'} unit="m" />
                    <Fact label="at km" value={stats?.driver ? stats.driver.km.toFixed(1) : '–'} />
                  </div>
                </>
              ) : (
                <div className="flex gap-3">
                  <span className="mt-0.5 text-clear"><IconCheck /></span>
                  <p className="text-base text-muted">
                    <span className="text-text">No warning.</span>{' '}
                    {stats?.driver ? `Driving at ${stats.driver.speed_kmh.toFixed(0)} km/h, km ${stats.driver.km.toFixed(1)}.` : 'The test driver is not on the road yet.'}
                  </p>
                </div>
              )}
            </div>
          </Panel>

          <Panel title="Event log" grow>
            <ol className="cr-log">
              {log.length === 0 && <li className="p-4 text-muted">Nothing yet. Events appear here, newest first.</li>}
              <AnimatePresence initial={false}>
              {log.map((l) => (
                <motion.li
                  key={l.id}
                  layout="position"
                  className="grid grid-cols-[auto_1fr] gap-x-3 border-t border-line px-4 py-3 leading-snug first:border-t-0"
                  {...rise}
                >
                  <span className="num pt-0.5 text-sm text-muted">{timeOf(l.ts)}</span>
                  <span className={l.tone === 'hazard' ? 'text-hazard' : l.tone === 'clear' ? 'text-clear' : 'text-sodium'}>{l.text}</span>
                </motion.li>
              ))}
              </AnimatePresence>
            </ol>
          </Panel>
        </aside>

        {/* 5 · bottom bar: demo controls, then the AWS pipeline as it fires */}
        <footer className="cr-foot flex flex-col gap-4 border-t border-line px-4 py-3 lg:flex-row lg:items-center lg:gap-8 lg:px-6">
          {canControl ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3" role="group" aria-label="Demo scenario">
              <span className="text-sm text-muted">Demo</span>
              <div className="flex gap-2">
                {running && <Btn onClick={() => run('pause')}>Pause</Btn>}
                {scn?.status === 'PAUSED' && <Btn onClick={() => run('resume')}>Resume</Btn>}
                {(!scn || scn.status === 'IDLE' || scn.status === 'FINISHED' || scn.status === 'STOPPED') && (
                  <Btn primary onClick={() => run('start')}>Start scenario</Btn>
                )}
                <Btn onClick={() => run('reset')}>Reset</Btn>
              </div>
              <Field label="Fog">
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
              <Field label="Voice">
                <select className={SELECT} value={scn?.lang ?? 'en'} onChange={(e) => run('lang', { lang: e.target.value })}>
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                </select>
              </Field>
              {demoToken.needed() && <TokenField />}
              {err && <span className="text-sm text-sodium" role="alert">{err}</span>}
            </div>
          ) : (
            <p className="text-sm text-muted">No control endpoint. Run the local simulator or deploy the stack.</p>
          )}

          <ol className="cr-pipeline num" aria-label="AWS pipeline">
            <li className="mr-1 text-muted">AWS</li>
            {STAGES.map((s, i) => {
              const hot = pulse[s] && now - pulse[s] < 1500
              return (
                <li key={s} className="flex items-center gap-2">
                  {i > 0 && <span className={`h-px w-3 transition-colors duration-300 ${hot ? 'bg-sodium' : 'bg-line'}`} aria-hidden="true" />}
                  <span className={`cr-stage ${hot ? 'text-sodium' : 'text-muted'}`}>
                    {STAGE_LABEL[s]}
                  </span>
                </li>
              )
            })}
          </ol>
        </footer>
      </main>
    </div>
  )
}

const SELECT = 'rounded-sm border border-line bg-ink px-3 py-2 text-base text-text'

// On phones the alert rail comes first. Load the map only as its own zone approaches.
// The feed stays subscribed; onReady replays the current road state into the map.
function VisibleMap({ onReady }: { onReady: (api: MapApi) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect() }
    }, { rootMargin: '128px' })
    if (host.current) observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  return <div ref={host} className="absolute inset-0">
    {visible && <Suspense fallback={<p className="map-loading" role="status">Opening the live road…</p>}><MapView onReady={onReady} /></Suspense>}
  </div>
}

const timeOf = (ts: number) => new Date(ts * (ts < 1e12 ? 1000 : 1)).toLocaleTimeString('en-IN', { hour12: false })

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex items-center gap-2 text-sm text-muted">{label}{children}</label>
}

type Tone = 'hazard' | 'clear' | 'sodium'
const TONE: Record<Tone, string> = { hazard: 'text-hazard', clear: 'text-clear', sodium: 'text-sodium' }

function Kpi(props: {
  label: string
  value: string
  unit?: string
  note: string
  state?: Tone
  icon?: ReactNode
  meter?: { value: number; max: number; mark: number; markLabel: string }
  trend?: number[]
}) {
  const { label, value, unit, note, state, icon, meter, trend } = props
  return (
    <div className="cr-kpi relative flex min-w-0 flex-col gap-2 overflow-hidden border-line px-4 py-4 lg:px-6">
      <div className="flex items-center gap-2 text-sm text-muted">
        {icon && <span className={state ? TONE[state] : ''}>{icon}</span>}
        {label}
      </div>
      <NumberStat value={value !== '–' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : value} unit={unit} className={state ? TONE[state] : 'text-text'} />
      {meter && (
        <div className="relative mt-1 h-1.5 rounded-sm bg-line" role="img" aria-label={`${meter.value} of ${meter.max}; ${meter.markLabel}`}>
          <div className="cr-meter absolute inset-y-0 left-0 w-full origin-left rounded-sm bg-sodium" style={{ transform: `scaleX(${Math.min(1, meter.value / meter.max)})` }} />
          <div className="absolute -top-1 h-3.5 w-px bg-text" style={{ left: `${(meter.mark / meter.max) * 100}%` }} title={meter.markLabel} />
        </div>
      )}
      {meter && <div className="cr-threshold"><span>50 m</span><span>Dense fog mark</span></div>}
      {trend && <><Spark values={trend} /><div className="cr-threshold"><span>2 min trend</span><span>30 km/h threshold</span></div></>}
      <div className="cr-kpi-note">{note}</div>
    </div>
  )
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <div className="h-6" aria-hidden="true" />
  const max = 110
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${24 - (Math.min(v, max) / max) * 22}`).join(' ')
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full" role="img" aria-label="Mean speed over the last two minutes">
      <line x1="0" x2="100" y1={24 - (30 / max) * 22} y2={24 - (30 / max) * 22} stroke="var(--line)" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" className="text-text" />
    </svg>
  )
}

function Fact({ label, value, unit, strong }: { label: string; value: string; unit?: string; strong?: boolean }) {
  return (
    <div className={`cr-fact ${strong ? 'cr-fact--strong' : ''}`}>
      <div className="text-sm text-muted">{label}</div>
      <NumberStat value={value} unit={unit} />
    </div>
  )
}

function Legend() {
  return (
    <div className="map-legend num" aria-label="Map legend">
      <span className="flex items-center gap-2"><Dot c="var(--clear)" />flowing</span>
      <span className="flex items-center gap-2"><Dot c="var(--sodium)" />slowing</span>
      <span className="flex items-center gap-2"><Dot c="var(--hazard)" ring />stopped</span>
      <span className="flex items-center gap-2"><span className="inline-block h-3 w-3 rounded-full border-2 border-text" /> test driver</span>
      <span className="flex items-center gap-2"><span className="inline-block h-3 w-5 rounded-full bg-muted/40" /> fog</span>
    </div>
  )
}

function Dot({ c, ring }: { c: string; ring?: boolean }) {
  return <span className="inline-block h-3 w-3 rounded-full" style={{ background: c, boxShadow: ring ? `0 0 0 3px color-mix(in oklch, ${c} 30%, transparent)` : undefined }} />
}

function MapBtn({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Pill onClick={onClick}>
      {children}
    </Pill>
  )
}

function Panel({ id, title, count, grow, children }: { id?: string; title: string; count?: number; grow?: boolean; children: ReactNode }) {
  return (
    <section id={id} className={`cr-panel ${grow ? 'flex-1' : ''}`} aria-label={title}>
      <h2 className="flex items-center gap-2 px-4 pb-2 pt-4 text-sm font-semibold uppercase tracking-wide text-muted">
        {title}
        {count !== undefined && <span className="num rounded-sm bg-hazard px-1.5 text-ink">{count}</span>}
      </h2>
      {children}
    </section>
  )
}

function IconAlert() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.5 15 14H1z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M8 6v4M8 11.5v1" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function IconCheck() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.8 8.3 7 10.4l4.2-4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function Btn({ children, onClick, primary }: { children: ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <Pill onClick={onClick} primary={primary}>
      {children}
    </Pill>
  )
}

function TokenField() {
  const [v, setV] = useState(demoToken.get())
  return (
    <label className="flex items-center justify-between gap-3 text-base text-muted">
      Demo token
      <input
        type="password"
        name="fcs-demo-token"
        autoComplete="off"
        spellCheck={false}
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

// Control room: the live map, scenario controls, danger zones, what the test driver hears, and
// the AWS pipeline as it fires. See docs/PLAN.md, Phase 4.
// Layout follows control-room practice (FHWA TMC human-factors guidelines, EEMUA 201, ABB operator
// graphics): fixed zones that never overlap the map, the overview and alarms top-left, decision
// numbers shown against their thresholds, red kept for danger only, and every alarm labelled in
// words and shape as well as colour. Notes: docs/UX-REVIEW.md.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { CountTo } from '../ui/CountTo'
import { MapView, type MapApi } from '../map/MapView'
import { isCarsEvent } from '../map/layers/cars'
import type { ConnectionStatus } from '../realtime/events'
import { control, controlBase, demoToken, mergeState, type Verb } from '../realtime/control'
import { feedSource, subscribeFeed, type DriverMsg, type ScenarioState, type ZoneMsg } from '../realtime/feed'
import { clock, summarise, type Stats } from '../ui/stats'
import { SiteNav } from '../ui/SiteNav'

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
  // Display only: the last two minutes of mean speed towards Noida, for the trend line.
  const [trend, setTrend] = useState<number[]>([])

  // A reconnecting feed can replay an event; keep each id once.
  const addLog = (item: FeedItem) => setLog((l) => (l.some((x) => x.id === item.id) ? l : [item, ...l].slice(0, 30)))

  const onCars = useCallback((data: unknown) => {
    if (!isCarsEvent(data)) return
    api.current?.push(data)
    const st = summarise(data.ts, data.cars)
    setStats(st)
    setTrend((t) => [...t, st.north.mean].slice(-120))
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
      <div className="cr-grid">
        {/* 1 · header: identity, connection, clock, pages */}
        <header className="cr-head flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-4 py-3 lg:px-6">
          <h1 className="font-display text-lg font-extrabold lg:text-xl">Fog Crash Shield</h1>
          <span className="hidden text-sm text-muted xl:inline">Yamuna Expressway · Greater Noida to Agra · 165 km</span>
          <span className="ml-auto flex items-center gap-2 text-sm" aria-live="polite">
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${live ? 'cr-live bg-clear' : status === 'retrying' ? 'bg-sodium' : 'bg-muted'}`} aria-hidden="true" />
            <span className={live ? 'text-text' : 'text-muted'}>{live ? 'Live' : status === 'retrying' ? 'Reconnecting' : 'Waiting for feed'}</span>
            <span className="hidden text-muted sm:inline">· {scn?.backend === 'local-aws' ? 'Local AWS emulator' : SOURCE_LABEL[source]}</span>
          </span>
          <span className="num text-xl" title="Scenario clock" aria-label={`Scenario clock ${scn ? clock(scn.elapsed_s) : 'not started'}`}>
            {scn ? clock(scn.elapsed_s) : '--:--'}
          </span>
          <SiteNav className="w-full justify-end sm:w-auto" />
        </header>

        {/* 2 · the four decision numbers, each against its threshold */}
        <section className="cr-kpis grid grid-cols-2 border-b border-line lg:grid-cols-4" aria-label="Road status">
          <Kpi
            label="Danger zones"
            value={String(zones.size)}
            state={zones.size ? 'hazard' : 'clear'}
            note={zones.size ? `Stopped traffic inside fog` : 'Road clear. None open.'}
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
        <section className="cr-map relative min-h-[56svh] border-b border-line lg:min-h-0 lg:border-b-0 lg:border-r" aria-label="Live map">
          <MapView onReady={(a) => (api.current = a)} />
          <div className="cr-vignette pointer-events-none absolute inset-0" aria-hidden="true" />
          <Legend />
          <div className="absolute right-3 top-3 flex gap-2">
            <MapBtn onClick={() => api.current?.overview()}>Whole road</MapBtn>
            {stats?.driver && <MapBtn onClick={() => api.current?.follow('driver')}>Follow test driver</MapBtn>}
          </div>
          {source === 'none' && !stats && (
            <div className="absolute inset-x-4 top-16 max-w-[480px] rounded border border-line bg-asphalt p-6 text-base leading-relaxed text-muted lg:left-6">
              <h2 className="mb-3 text-2xl text-text">No live feed yet.</h2>
              Start the local simulator with <code className="num text-sodium">python -m functions.simulator.serve</code> and set{' '}
              <code className="num text-sodium">VITE_LOCAL_FEED=http://localhost:8787/events</code> in <code className="num">web/.env.local</code>, or deploy to AWS.
            </div>
          )}
        </section>

        {/* 4 · right rail: alerts first, then what the driver hears, then the log */}
        <aside className="cr-rail flex flex-col lg:overflow-y-auto" aria-label="Alerts and events">
          <Panel id="cr-alerts" title="Alerts" count={open.length || undefined}>
            {open.length === 0 ? (
              <div className="flex gap-3 p-4">
                <span className="mt-0.5 text-clear"><IconCheck /></span>
                <p className="text-base leading-relaxed text-muted">
                  <span className="text-text">All clear.</span> A danger zone opens when traffic in a 500 m stretch inside fog drops below 30 km/h.
                </p>
              </div>
            ) : (
              <ol>
                <AnimatePresence initial={false}>
                {open.slice(0, 5).map((z, i) => (
                  <motion.li
                    key={z.zone_id}
                    layout="position"
                    className="cr-alert overflow-hidden border-t border-line first:border-t-0"
                    initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, height: 0, transition: { duration: 0.35, ease: [0.7, 0, 0.84, 0] } }}
                    transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <div className={`flex flex-col gap-2 p-4 ${i === 0 ? 'cr-alert--top' : ''}`}>
                      <div className="flex items-center gap-2 text-sm">
                        <span className="text-hazard"><IconAlert /></span>
                        <span className="num font-semibold uppercase tracking-wide text-hazard">Danger</span>
                        <span className="num text-muted">{z.zone_id} · {z.dir === 'N' ? 'to Noida' : 'to Agra'}</span>
                        <span className="num ml-auto text-muted">{timeOf(z.ts)}</span>
                      </div>
                      <p className="font-display text-xl font-extrabold leading-tight">
                        Stopped traffic, km {z.km_lo.toFixed(1)} to {z.km_hi.toFixed(1)}
                      </p>
                      <p className="num text-sm text-muted">
                        traffic {z.speed_kmh.toFixed(0)} km/h · visibility {z.visibility_m} m · drivers behind are being warned
                      </p>
                      <button type="button" onClick={() => api.current?.flyToKm(z.km)} className="cr-btn mt-1 self-start">
                        Show on map
                      </button>
                    </div>
                  </motion.li>
                ))}
                </AnimatePresence>
                {open.length > 5 && <li className="border-t border-line px-4 py-3 text-sm text-muted">{open.length - 5} more on the map</li>}
              </ol>
            )}
          </Panel>

          <Panel title="Test driver hears">
            <div className="p-4" aria-live="polite">
              {advising ? (
                <>
                  <p className={`text-lg leading-snug ${driver.inside ? 'text-hazard' : 'text-sodium'}`}>&ldquo;{driver.text}&rdquo;</p>
                  <div className="num mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-line bg-line">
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
            <ol className="text-base">
              {log.length === 0 && <li className="p-4 text-muted">Nothing yet. Events appear here, newest first.</li>}
              <AnimatePresence initial={false}>
              {log.map((l) => (
                <motion.li
                  key={l.id}
                  layout="position"
                  className="grid grid-cols-[auto_1fr] gap-x-3 border-t border-line px-4 py-3 leading-snug first:border-t-0"
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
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
              {err && <span className="text-sm text-hazard" role="alert">{err}</span>}
            </div>
          ) : (
            <p className="text-sm text-muted">No control endpoint. Run the local simulator or deploy the stack.</p>
          )}

          <ol className="num flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm lg:ml-auto lg:flex-nowrap" aria-label="AWS pipeline">
            <li className="mr-1 text-muted">AWS</li>
            {STAGES.map((s, i) => {
              const hot = pulse[s] && now - pulse[s] < 1500
              return (
                <li key={s} className="flex items-center gap-2">
                  {i > 0 && <span className={`h-px w-3 transition-colors duration-300 ${hot ? 'bg-sodium' : 'bg-line'}`} aria-hidden="true" />}
                  <span className={`rounded-sm border px-2 py-1 transition-colors duration-300 ${hot ? 'border-sodium text-sodium' : 'border-line text-muted'}`}>
                    {STAGE_LABEL[s]}
                  </span>
                </li>
              )
            })}
          </ol>
        </footer>
      </div>
    </div>
  )
}

const SELECT = 'rounded-sm border border-line bg-ink px-3 py-2 text-base text-text'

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
      {/* When a tile turns red, it flashes once so the change is caught from across the room. */}
      <AnimatePresence>
        {state === 'hazard' && (
          <motion.div
            key="flash"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-hazard"
            initial={{ opacity: 0.22 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
          />
        )}
      </AnimatePresence>
      <div className="flex items-center gap-2 text-sm text-muted">
        {icon && <span className={state ? TONE[state] : ''}>{icon}</span>}
        {label}
      </div>
      <div className={`flex items-baseline gap-1.5 font-display text-[48px] font-extrabold leading-none tracking-[-0.03em] tabular-nums lg:text-[72px] ${state ? TONE[state] : 'text-text'}`}>
        {/^\d+$/.test(value) ? <CountTo value={Number(value)} /> : value}
        {unit && <span className="text-base font-normal text-muted">{unit}</span>}
      </div>
      {meter && (
        <div className="relative mt-1 h-1.5 rounded-sm bg-line" role="img" aria-label={`${meter.value} of ${meter.max}; ${meter.markLabel}`}>
          <div className="cr-meter absolute inset-y-0 left-0 w-full origin-left rounded-sm bg-sodium" style={{ transform: `scaleX(${Math.min(1, meter.value / meter.max)})` }} />
          <div className="absolute -top-1 h-3.5 w-px bg-text" style={{ left: `${(meter.mark / meter.max) * 100}%` }} title={meter.markLabel} />
        </div>
      )}
      {trend && <Spark values={trend} />}
      <div className="truncate text-sm text-muted">{note}</div>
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
    <div className="bg-asphalt px-3 py-2">
      <div className="text-sm text-muted">{label}</div>
      <div className={strong ? 'text-[32px] font-semibold leading-tight' : 'text-xl'}>
        {value}
        {unit && <span className="ml-1 text-sm text-muted">{unit}</span>}
      </div>
    </div>
  )
}

function Legend() {
  return (
    <div className="num absolute bottom-3 left-3 right-14 flex flex-wrap gap-x-4 gap-y-1 rounded-sm border border-line bg-ink/90 px-3 py-2 text-sm lg:right-auto lg:flex-col lg:gap-1.5" aria-label="Map legend">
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
    <button type="button" onClick={onClick} className="rounded-sm border border-line bg-ink/90 px-3 py-2 text-sm text-text transition-colors hover:border-muted">
      {children}
    </button>
  )
}

function Panel({ id, title, count, grow, children }: { id?: string; title: string; count?: number; grow?: boolean; children: ReactNode }) {
  return (
    <section id={id} className={`border-b border-line ${grow ? 'flex-1' : ''}`} aria-label={title}>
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
    <button type="button" onClick={onClick} className={primary ? 'cr-btn cr-btn--primary' : 'cr-btn'}>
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

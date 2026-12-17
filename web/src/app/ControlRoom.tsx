import { useCallback, useEffect, useRef, useState } from 'react'
import { MapView, type MapApi } from '../map/MapView'
import { isCarsEvent, type Car } from '../map/layers/cars'
import type { ConnectionStatus } from '../realtime/events'
import { feedSource, subscribeCars } from '../realtime/feed'

declare global {
  interface Window {
    __fcsPush?: (data: unknown) => void
  }
}

type Stats = {
  ts: number
  n: number
  north: { n: number; mean: number }
  south: { n: number; mean: number }
  slow: number
  slowest: Car | null
  driver: Car | null
}

export function summarise(ts: number, cars: Car[]): Stats {
  const side = (d: 'N' | 'S') => {
    const s = cars.filter((c) => c.dir === d && c.kind !== 'driver')
    return { n: s.length, mean: s.reduce((a, c) => a + c.speed_kmh, 0) / Math.max(1, s.length) }
  }
  const slowest = cars.filter((c) => c.kind !== 'driver').reduce<Car | null>((m, c) => (!m || c.speed_kmh < m.speed_kmh ? c : m), null)
  return {
    ts,
    n: cars.length,
    north: side('N'),
    south: side('S'),
    slow: cars.filter((c) => c.speed_kmh < 30).length,
    slowest,
    driver: cars.find((c) => c.kind === 'driver') ?? null,
  }
}

const SOURCE_LABEL = { aws: 'AWS · AppSync Events', local: 'Local simulator', none: 'Test feed' } as const
const STATUS_LABEL: Record<ConnectionStatus, string> = { connecting: 'Connecting', live: 'Live', retrying: 'Reconnecting', closed: 'Closed' }

export function ControlRoom() {
  const api = useRef<MapApi | null>(null)
  const source = feedSource()
  const [status, setStatus] = useState<ConnectionStatus>(source === 'none' ? 'closed' : 'connecting')
  const [stats, setStats] = useState<Stats | null>(null)

  const handle = useCallback((data: unknown) => {
    if (!isCarsEvent(data)) return
    api.current?.push(data)
    setStats(summarise(data.ts, data.cars))
    setStatus('live')
  }, [])

  useEffect(() => {
    if (import.meta.env.DEV) window.__fcsPush = handle // lets tests drive the map without a feed
    return subscribeCars(handle, setStatus)
  }, [handle])

  const clock = stats ? new Date(stats.ts * 1000).toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' }) : '--:--:--'
  const dot = status === 'live' ? 'bg-clear' : source === 'none' ? 'bg-muted' : 'bg-sodium'

  return (
    <div className="relative h-full w-full overflow-hidden bg-ink">
      <MapView onReady={(a) => (api.current = a)} />
      <div className="vignette pointer-events-none absolute inset-0" />

      <header className="absolute inset-x-0 top-0 flex items-center gap-5 border-b border-line bg-ink/85 px-5 py-3 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <Mark />
          <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-text">Fog Crash Shield</h1>
        </div>
        <span className="hidden text-xs text-muted sm:inline">Yamuna Expressway · Greater Noida ⇄ Agra</span>
        <span className="ml-auto flex items-center gap-2 text-xs text-muted" aria-live="polite">
          <span className={`${status === 'live' ? 'live-dot' : ''} inline-block h-2 w-2 rounded-full ${dot}`} />
          <span className="text-text">{source === 'none' && !stats ? 'Waiting for a feed' : STATUS_LABEL[status]}</span>
          <span className="hidden md:inline">· {SOURCE_LABEL[source]}</span>
        </span>
        <span className="num text-sm text-text" title="Simulated time, IST">{clock}</span>
      </header>

      <aside className="absolute right-4 top-[68px] hidden w-[300px] flex-col gap-3 md:flex">
        <Panel title="Carriageways">
          <Side label="Agra → Noida" dir="N" n={stats?.north.n} mean={stats?.north.mean} />
          <Side label="Noida → Agra" dir="S" n={stats?.south.n} mean={stats?.south.mean} />
        </Panel>
        <Panel title="Watch">
          <Row label="Vehicles under 30 km/h" value={stats ? String(stats.slow) : '–'} tone={stats && stats.slow > 0 ? 'text-hazard' : undefined} />
          <Row
            label="Slowest vehicle"
            value={stats?.slowest ? `${stats.slowest.speed_kmh.toFixed(0)} km/h` : '–'}
            sub={stats?.slowest ? `km ${stats.slowest.km.toFixed(1)} · ${stats.slowest.dir === 'N' ? 'to Noida' : 'to Agra'}` : undefined}
            tone={stats?.slowest && stats.slowest.speed_kmh < 30 ? 'text-hazard' : undefined}
            onClick={stats?.slowest ? () => api.current?.flyToKm(stats.slowest!.km) : undefined}
          />
          <Row
            label="Test driver"
            value={stats?.driver ? `${stats.driver.speed_kmh.toFixed(0)} km/h` : '–'}
            sub={stats?.driver ? `km ${stats.driver.km.toFixed(1)} · visibility ${stats.driver.visibility_m} m` : undefined}
            onClick={stats?.driver ? () => api.current?.flyToKm(stats.driver!.km) : undefined}
          />
        </Panel>
        <Legend />
      </aside>

      <div className="absolute inset-x-3 bottom-3 flex gap-px overflow-hidden rounded-lg border border-line bg-line md:hidden">
        <MiniStat label="To Noida" value={stats ? `${stats.north.mean.toFixed(0)}` : '–'} unit="km/h" />
        <MiniStat label="To Agra" value={stats ? `${stats.south.mean.toFixed(0)}` : '–'} unit="km/h" />
        <MiniStat label="Under 30" value={stats ? String(stats.slow) : '–'} tone={stats && stats.slow > 0 ? 'text-hazard' : undefined} />
      </div>

      {source === 'none' && !stats && (
        <div className="absolute left-1/2 top-1/2 w-[min(440px,90vw)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line bg-asphalt/95 p-5 text-sm leading-relaxed text-muted">
          <p className="mb-2 font-medium text-text">No live feed yet</p>
          Run <code className="num text-sodium">bash scripts/deploy.sh</code> to connect to AWS, or start the local simulator with{' '}
          <code className="num text-sodium">python -m functions.simulator.serve</code> and set{' '}
          <code className="num text-sodium">VITE_LOCAL_FEED</code> in <code className="num">web/.env.local</code>.
        </div>
      )}
    </div>
  )
}

function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 1.5 17.5 4.5v5.2c0 4.3-3.1 7.4-7.5 8.8-4.4-1.4-7.5-4.5-7.5-8.8V4.5z" fill="none" stroke="#F2A33A" strokeWidth="1.6" />
      <path d="M5.5 9.5h9M6.5 12.5h7" stroke="#E6EBF0" strokeOpacity=".55" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-asphalt/90 backdrop-blur-md">
      <h2 className="border-b border-line px-4 py-2 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">{title}</h2>
      <div className="divide-y divide-line">{children}</div>
    </section>
  )
}

function Side({ label, dir, n, mean }: { label: string; dir: 'N' | 'S'; n?: number; mean?: number }) {
  const pct = mean === undefined ? 0 : Math.min(100, (mean / 100) * 100)
  const tone = mean === undefined ? 'bg-line' : mean < 30 ? 'bg-hazard' : mean < 60 ? 'bg-sodium' : 'bg-clear'
  return (
    <div className="px-4 py-3">
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-text">{label}</span>
        <span className="num text-sm text-text">
          {mean === undefined ? '–' : mean.toFixed(0)} <span className="text-muted">km/h</span>
        </span>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-line">
        <div className={`h-full rounded-full ${tone} transition-[width] duration-700`} style={{ width: `${pct}%` }} />
      </div>
      <div className="num mt-1.5 text-[11px] text-muted">{n ?? '–'} vehicles · dir {dir}</div>
    </div>
  )
}

function Row({ label, value, sub, tone, onClick }: { label: string; value: string; sub?: string; tone?: string; onClick?: () => void }) {
  const body = (
    <>
      <div className="min-w-0 text-left">
        <div className="text-sm text-text">{label}</div>
        {sub && <div className="num truncate text-[11px] text-muted">{sub}</div>}
      </div>
      <div className={`num shrink-0 text-base ${tone ?? 'text-text'}`}>{value}</div>
    </>
  )
  return onClick ? (
    <button type="button" onClick={onClick} className="flex w-full items-center justify-between gap-3 px-4 py-3 hover:bg-line/40 focus-visible:bg-line/40 focus-visible:outline-none" title="Show on map">
      {body}
    </button>
  ) : (
    <div className="flex items-center justify-between gap-3 px-4 py-3">{body}</div>
  )
}

function Legend() {
  return (
    <section className="rounded-lg border border-line bg-asphalt/90 px-4 py-3 backdrop-blur-md">
      <div className="mb-2 flex justify-between text-[11px] uppercase tracking-[0.12em] text-muted">
        <span>Speed</span>
        <span className="num normal-case tracking-normal">km/h</span>
      </div>
      <div className="h-1.5 rounded-full" style={{ background: 'linear-gradient(90deg,#FF4A3D 0%,#FF4A3D 15%,#F2A33A 40%,#39D39B 85%)' }} />
      <div className="num mt-1 flex justify-between text-[11px] text-muted">
        <span>0</span><span>25</span><span>50</span><span>90+</span>
      </div>
      <div className="mt-3 flex items-center gap-4 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-2 rounded-full bg-clear" />car</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-full bg-clear" />bus / truck</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-full border-2 border-text" />test driver</span>
      </div>
    </section>
  )
}

function MiniStat({ label, value, unit, tone }: { label: string; value: string; unit?: string; tone?: string }) {
  return (
    <div className="flex-1 bg-asphalt/95 px-3 py-2">
      <div className="text-[10px] uppercase tracking-[0.12em] text-muted">{label}</div>
      <div className={`num text-base ${tone ?? 'text-text'}`}>
        {value} {unit && <span className="text-xs text-muted">{unit}</span>}
      </div>
    </div>
  )
}

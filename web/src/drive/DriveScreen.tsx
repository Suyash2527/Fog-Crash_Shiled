// The phone in the test driver's car: one big number (the speed to slow to), how far the danger
// is, and the spoken warning. Amber when a zone is ahead, red inside it, green when clear.
import { animate } from 'motion'
import { useEffect, useRef, useState } from 'react'
import { control, controlBase } from '../realtime/control'
import type { ConnectionStatus } from '../realtime/events'
import { subscribeFeed, type DriverMsg } from '../realtime/feed'
import { SiteNav } from '../ui/SiteNav'
import { buzz, speak, unlockAudio } from './voice'

type Lang = 'en' | 'hi'
const T = {
  en: { start: 'Start drive', clear: 'Road ahead is clear', slow: 'Slow to', ahead: 'ahead', inZone: 'In danger zone', now: 'Now', kmh: 'km/h', vis: 'Visibility', you: 'Your speed', live: 'Live', offline: 'Not connected' },
  hi: { start: 'ड्राइव शुरू करें', clear: 'आगे सड़क साफ़ है', slow: 'रफ़्तार करें', ahead: 'आगे', inZone: 'ख़तरे के क्षेत्र में', now: 'अभी', kmh: 'किमी/घं', vis: 'दृश्यता', you: 'आपकी रफ़्तार', live: 'जुड़ा है', offline: 'जुड़ा नहीं' },
}

export function distanceLabel(m: number | undefined): string {
  if (m === undefined) return ''
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 50) * 50} m`
}

/** The advised speed counts to each new value instead of jumping. */
function CountTo({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const last = useRef(value)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce || last.current === value) {
      el.textContent = String(value)
      last.current = value
      return
    }
    const c = animate(last.current, value, {
      duration: 0.4,
      ease: [0.65, 0, 0.35, 1],
      onUpdate: (v) => (el.textContent = String(Math.round(v))),
    })
    last.current = value
    return () => c.stop()
  }, [value])
  return <span ref={ref}>{value}</span>
}

export function DriveScreen() {
  const [started, setStarted] = useState(false)
  const [msg, setMsg] = useState<DriverMsg | null>(null)
  const [speed, setSpeed] = useState<number | null>(null)
  const [lang, setLang] = useState<Lang>('en')
  const [status, setStatus] = useState<ConnectionStatus>('connecting')
  const startedRef = useRef(false)

  useEffect(
    () =>
      subscribeFeed({
        driver: (d) => {
          setMsg(d)
          if (d.lang) setLang(d.lang)
          if (startedRef.current && d.type === 'advisory' && d.speak) {
            speak(d)
            buzz(!!d.inside)
          }
        },
        cars: (ev) => {
          const me = ev.cars.find((c) => c.car_id === 'driver')
          if (me) setSpeed(me.speed_kmh)
        },
        state: (s) => s.lang && setLang(s.lang),
        reset: () => setMsg(null),
        status: setStatus,
      }),
    [],
  )

  const begin = async () => {
    unlockAudio()
    startedRef.current = true
    setStarted(true)
    try {
      await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<unknown> } }).wakeLock?.request('screen')
    } catch {
      /* the screen may dim; the warnings still play */
    }
  }

  const switchLang = async (l: Lang) => {
    setLang(l)
    if (controlBase()) await control('lang', { lang: l }).catch(() => {})
  }

  const t = T[lang]
  // Colour only once the drive has started, so the start screen always reads the same.
  const warn = started && msg?.type === 'advisory'
  const inside = warn && msg?.inside
  const bg = inside ? 'bg-hazard' : warn ? 'bg-sodium' : 'bg-ink'
  const fg = warn ? 'text-ink' : 'text-text'

  return (
    <div className={`flex h-full w-full flex-col ${bg} ${fg} transition-colors duration-300`} style={{ transitionTimingFunction: 'cubic-bezier(0.65,0,0.35,1)' }}>
      <header className={`flex items-center gap-3 border-b px-3 py-3 text-sm sm:gap-4 sm:px-4 ${warn ? 'border-ink/20' : 'border-line'}`}>
        {started ? (
          <span className="font-display font-extrabold">Fog Crash Shield</span>
        ) : (
          <SiteNav className="-ml-2.5" />
        )}
        {/* the driver must be able to trust the screen: say whether warnings can reach it */}
        <span className="num ml-auto flex items-center gap-2" aria-live="polite">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${status === 'live' ? (warn ? 'bg-ink' : 'bg-clear') : 'bg-muted'}`} aria-hidden="true" />
          <span className={status === 'live' ? 'sr-only sm:not-sr-only' : ''}>{status === 'live' ? t.live : t.offline}</span>
        </span>
        <div className="flex overflow-hidden rounded-sm border border-current text-sm">
          {(['en', 'hi'] as const).map((l) => (
            <button key={l} type="button" onClick={() => switchLang(l)} aria-pressed={lang === l} className={`min-h-10 min-w-11 px-3 py-1 ${lang === l ? 'bg-current' : ''}`}>
              <span className={lang === l ? (warn ? 'text-sodium' : 'text-ink') : ''} style={lang === l && inside ? { color: 'var(--hazard)' } : undefined}>
                {l === 'en' ? 'EN' : 'हिं'}
              </span>
            </button>
          ))}
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center" aria-live="assertive">
        {!started ? (
          <div className="flex w-full max-w-sm flex-col items-start gap-6 text-left">
            <p className="num text-sm text-muted">Yamuna Expressway · driver screen</p>
            <h1 className="text-[40px]">Keep this screen on. It will speak when the road ahead stops.</h1>
            <button type="button" onClick={begin} className="w-full rounded-sm bg-sodium px-6 py-4 text-left font-display text-xl font-extrabold text-ink transition-[filter] hover:brightness-110">
              {t.start} →
            </button>
          </div>
        ) : warn ? (
          <>
            <div className="num text-xl font-medium">{inside ? t.inZone : `${distanceLabel(msg?.distance_m)} ${t.ahead}`}</div>
            <div className="font-display text-xl font-extrabold">{t.slow}</div>
            <div className="num text-[160px] font-semibold leading-none tracking-[-0.04em] sm:text-[200px]">
              <CountTo value={msg?.advised_kmh ?? 0} />
            </div>
            <div className="num text-xl">{t.kmh}</div>
            {speed !== null && (
              <div className="num mt-2 flex items-baseline gap-3 border-y border-current/30 px-4 py-2 text-xl">
                <span className="opacity-70">{t.you}</span>
                <span className="text-[40px] font-semibold leading-none">{speed.toFixed(0)}</span>
                <span className="opacity-70">{t.kmh}</span>
              </div>
            )}
            <p className="max-w-md text-xl">{msg?.text}</p>
          </>
        ) : (
          <>
            <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">
              <circle cx="48" cy="48" r="44" fill="none" stroke="var(--clear)" strokeWidth="2" />
              <path d="M30 50 L43 62 L67 36" fill="none" stroke="var(--clear)" strokeWidth="2" />
            </svg>
            <div className="font-display text-[28px] font-extrabold text-clear">{t.clear}</div>
          </>
        )}
      </main>

      <footer className={`num flex justify-between border-t px-4 py-4 text-sm ${warn ? 'border-ink/20' : 'border-line'}`}>
        <span>{warn ? '' : `${t.you}: ${speed === null ? '–' : `${speed.toFixed(0)} ${t.kmh}`}`}</span>
        <span>{t.vis}: {msg ? `${msg.visibility_m} m` : '–'}</span>
      </footer>
    </div>
  )
}

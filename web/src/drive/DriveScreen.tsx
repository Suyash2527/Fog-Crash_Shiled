// The phone in the test driver's car: one big number (the speed to slow to), how far the danger
// is, and the spoken warning. Amber when a zone is ahead, red inside it, green when clear.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { control, controlBase } from '../realtime/control'
import { subscribeFeed, type DriverMsg } from '../realtime/feed'
import { buzz, speak, unlockAudio } from './voice'

type Lang = 'en' | 'hi'
const T = {
  en: { start: 'Start drive', clear: 'Road ahead is clear', slow: 'Slow to', ahead: 'ahead', inZone: 'In danger zone', now: 'Now', kmh: 'km/h', vis: 'Visibility', you: 'Your speed' },
  hi: { start: 'ड्राइव शुरू करें', clear: 'आगे सड़क साफ़ है', slow: 'रफ़्तार करें', ahead: 'आगे', inZone: 'ख़तरे के क्षेत्र में', now: 'अभी', kmh: 'किमी/घं', vis: 'दृश्यता', you: 'आपकी रफ़्तार' },
}

export function distanceLabel(m: number | undefined): string {
  if (m === undefined) return ''
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 50) * 50} m`
}

export function DriveScreen() {
  const [started, setStarted] = useState(false)
  const [msg, setMsg] = useState<DriverMsg | null>(null)
  const [speed, setSpeed] = useState<number | null>(null)
  const [lang, setLang] = useState<Lang>('en')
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
  const warn = msg?.type === 'advisory'
  const inside = warn && msg?.inside
  const bg = inside ? 'bg-hazard' : warn ? 'bg-sodium' : 'bg-ink'
  const fg = warn ? 'text-ink' : 'text-text'

  return (
    <div className={`flex h-full w-full flex-col ${bg} ${fg} transition-colors duration-300`}>
      <header className="flex items-center gap-3 px-4 py-3 text-sm">
        <Link to="/" className="opacity-70 hover:opacity-100">← Control room</Link>
        <div className="ml-auto flex overflow-hidden rounded border border-current text-xs">
          {(['en', 'hi'] as const).map((l) => (
            <button key={l} type="button" onClick={() => switchLang(l)} className={`px-3 py-1 ${lang === l ? 'bg-current' : ''}`}>
              <span className={lang === l ? (warn ? 'text-sodium' : 'text-ink') : ''} style={lang === l && inside ? { color: '#FF4A3D' } : undefined}>
                {l === 'en' ? 'EN' : 'हिं'}
              </span>
            </button>
          ))}
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center" aria-live="assertive">
        {!started ? (
          <button type="button" onClick={begin} className="rounded-full bg-sodium px-10 py-5 text-xl font-semibold text-ink">
            {t.start}
          </button>
        ) : warn ? (
          <>
            <div className="text-lg font-medium uppercase tracking-[0.12em]">{inside ? t.inZone : `${distanceLabel(msg?.distance_m)} ${t.ahead}`}</div>
            <div className="text-base">{t.slow}</div>
            <div className="num text-[34vw] font-semibold leading-none sm:text-[180px]">{msg?.advised_kmh}</div>
            <div className="text-base">{t.kmh}</div>
            <p className="max-w-md text-lg">{msg?.text}</p>
          </>
        ) : (
          <>
            <div className="h-24 w-24 rounded-full border-4 border-clear" />
            <div className="text-2xl text-clear">{t.clear}</div>
          </>
        )}
      </main>

      <footer className="num flex justify-between px-5 py-4 text-sm opacity-80">
        <span>{t.you}: {speed === null ? '–' : `${speed.toFixed(0)} ${t.kmh}`}</span>
        <span>{t.vis}: {msg ? `${msg.visibility_m} m` : '–'}</span>
      </footer>
    </div>
  )
}

// The phone in the test driver's car, read in a glance at speed: the speed to slow to, how far
// the stop is, and a chime then a voice. Yellow like a caution sign when stopped traffic is ahead,
// red when the driver is inside it, calm graphite when the road is clear.
import { motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { control, controlBase } from '../realtime/control'
import type { ConnectionStatus } from '../realtime/events'
import { subscribeFeed, type DriverMsg } from '../realtime/feed'
import { CountTo } from '../ui/CountTo'
import { SiteNav } from '../ui/SiteNav'
import { buzz, setMuted, speak, testVoice, unlockAudio } from './voice'

type Lang = 'en' | 'hi'
const T = {
  en: {
    start: 'Start drive', test: 'Test voice', intro: 'Keep this screen on. It speaks up when traffic has stopped ahead of you in fog.',
    how: ['A chime, then a voice tells you the speed to slow to.', 'Yellow means stopped traffic ahead. Red means you are in it.', 'Set the volume now with Test voice.'],
    clear: 'Road ahead is clear', slow: 'Slow to', ahead: 'to stopped traffic', inZone: 'Stopped traffic around you',
    kmh: 'km/h', vis: 'Visibility', you: 'Your speed', slowBy: 'Slow down by', ok: 'Speed is safe', live: 'Live', offline: 'Not connected',
    sound: 'Sound', on: 'on', off: 'off', stop: 'stop',
  },
  hi: {
    start: 'ड्राइव शुरू करें', test: 'आवाज़ जाँचें', intro: 'यह स्क्रीन चालू रखें। कोहरे में आगे ट्रैफ़िक रुका हो तो यह बोलकर बताएगी।',
    how: ['पहले घंटी, फिर आवाज़ बताएगी कि रफ़्तार कितनी करनी है।', 'पीला: आगे ट्रैफ़िक रुका है। लाल: आप उसी में हैं।', 'अभी "आवाज़ जाँचें" से आवाज़ ठीक करें।'],
    clear: 'आगे सड़क साफ़ है', slow: 'रफ़्तार करें', ahead: 'आगे रुका ट्रैफ़िक', inZone: 'आपके आसपास ट्रैफ़िक रुका है',
    kmh: 'किमी/घं', vis: 'दृश्यता', you: 'आपकी रफ़्तार', slowBy: 'इतनी कम करें', ok: 'रफ़्तार ठीक है', live: 'जुड़ा है', offline: 'जुड़ा नहीं',
    sound: 'आवाज़', on: 'चालू', off: 'बंद', stop: 'रुकाव',
  },
}

/** How far along the 3 km warning stretch the driver is: 0 at first warning, 1 at the stop. */
export function approach(m: number | undefined): number {
  if (m === undefined) return 0
  return Math.max(0, Math.min(1, 1 - m / 3000))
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
  const [status, setStatus] = useState<ConnectionStatus>('connecting')
  const startedRef = useRef(false)
  const [mute, setMute] = useState(false)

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
  const inside = !!(warn && msg?.inside)
  const bg = inside ? 'bg-hazard' : warn ? 'bg-sodium' : 'bg-ink'
  const fg = warn ? 'text-ink' : 'text-text'
  const over = warn && speed !== null && msg?.advised_kmh !== undefined ? Math.round(speed - msg.advised_kmh) : 0
  const toggleMute = () => {
    setMute((m) => {
      setMuted(!m)
      return !m
    })
  }

  return (
    <div className={`drv flex h-full w-full flex-col ${bg} ${fg} transition-colors duration-500`} style={{ transitionTimingFunction: 'cubic-bezier(0.65,0,0.35,1)' }}>
      <header className={`flex items-center gap-3 border-b px-3 py-3 text-sm sm:gap-4 sm:px-4 ${warn ? 'border-ink/15' : 'border-line'}`}>
        {started ? <span className="font-display text-base font-extrabold">Fog Crash Shield</span> : <SiteNav className="-ml-2.5" />}
        {/* the driver must be able to trust the screen: say whether warnings can reach it */}
        <span className="num ml-auto flex items-center gap-2" aria-live="polite">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${status === 'live' ? (warn ? 'bg-ink' : 'bg-clear') : 'bg-muted'}`} aria-hidden="true" />
          <span className={status === 'live' ? 'sr-only sm:not-sr-only' : ''}>{status === 'live' ? t.live : t.offline}</span>
        </span>
        {started && (
          <button type="button" onClick={toggleMute} aria-pressed={!mute} className="drv-pill min-h-10 px-3 text-sm">
            {t.sound} {mute ? t.off : t.on}
          </button>
        )}
        <div className="drv-pill flex overflow-hidden text-sm">
          {(['en', 'hi'] as const).map((l) => (
            <button key={l} type="button" onClick={() => switchLang(l)} aria-pressed={lang === l} className={`min-h-10 min-w-11 px-3 ${lang === l ? 'bg-current' : ''}`}>
              <span className={lang === l ? (inside ? 'text-hazard' : warn ? 'text-sodium' : 'text-ink') : ''}>{l === 'en' ? 'EN' : 'हिं'}</span>
            </button>
          ))}
        </div>
      </header>

      <main className="flex flex-1 flex-col justify-center px-6 py-8" aria-live="assertive">
        {!started ? (
          <div className="mx-auto flex w-full max-w-md flex-col gap-8">
            <h1 className="font-display text-[34px] font-extrabold leading-[1.1] tracking-[-0.02em] sm:text-[40px]">{t.intro}</h1>
            <ul className="flex flex-col gap-3 text-base text-muted">
              {t.how.map((h, i) => (
                <li key={h} className="flex gap-3">
                  <span className={`mt-2 inline-block h-2 w-2 shrink-0 rounded-full ${i === 1 ? 'bg-sodium' : 'bg-muted'}`} aria-hidden="true" />
                  {h}
                </li>
              ))}
            </ul>
            <div className="flex flex-col gap-3">
              <button type="button" onClick={begin} className="rounded-full bg-sodium px-6 py-4 font-display text-xl font-extrabold text-ink transition-[filter] hover:brightness-110">
                {t.start}
              </button>
              <button
                type="button"
                onClick={() => {
                  unlockAudio()
                  testVoice(lang)
                }}
                className="rounded-full border border-line px-6 py-3 text-base text-text transition-colors hover:border-muted"
              >
                {t.test}
              </button>
            </div>
          </div>
        ) : warn ? (
          <motion.div
            key={inside ? 'inside' : 'ahead'}
            className="mx-auto flex w-full max-w-md flex-col items-center gap-5 text-center"
            initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          >
            {inside ? (
              <div className="font-display text-[28px] font-extrabold leading-tight">{t.inZone}</div>
            ) : (
              <div className="w-full">
                <div className="flex flex-col items-center gap-1">
                  <span className="font-display text-[48px] font-extrabold leading-none tracking-[-0.02em]">{distanceLabel(msg?.distance_m)}</span>
                  <span className="text-lg">{t.ahead}</span>
                </div>
                {/* the stretch to the stop: the car mark moves right as the stop gets closer */}
                <div className="relative mt-4 h-2 w-full rounded-full bg-ink/15" role="img" aria-label={`${distanceLabel(msg?.distance_m)} ${t.ahead}`}>
                  <div className="drv-track absolute inset-y-0 left-0 w-full origin-left rounded-full bg-ink" style={{ transform: `scaleX(${approach(msg?.distance_m)})` }} />
                  <span className="absolute -top-1.5 right-0 h-5 w-1 rounded-full bg-ink" aria-hidden="true" />
                </div>
                <div className="num mt-1 flex justify-between text-sm opacity-70">
                  <span>3 km</span>
                  <span>{t.stop}</span>
                </div>
              </div>
            )}
            <div className="flex flex-col items-center">
              <div className="font-display text-xl font-extrabold">{t.slow}</div>
              <div className="font-display text-[168px] font-extrabold leading-[0.9] tracking-[-0.05em] tabular-nums sm:text-[208px]">
                <CountTo value={msg?.advised_kmh ?? 0} />
              </div>
              <div className="num text-xl">{t.kmh}</div>
            </div>
            {speed !== null && (
              <div className="flex w-full items-center justify-between gap-3 rounded-full border border-current/25 px-5 py-2.5 text-base">
                <span className="flex items-baseline gap-2 whitespace-nowrap">
                  {t.you} <strong className="font-display text-[28px] font-extrabold leading-none">{speed.toFixed(0)}</strong>
                </span>
                <span className="whitespace-nowrap font-semibold">{over > 5 ? `${t.slowBy} ${over}` : t.ok}</span>
              </div>
            )}
            <p className="text-xl leading-snug">{msg?.text}</p>
          </motion.div>
        ) : (
          <motion.div
            key="clear"
            className="mx-auto flex w-full max-w-md flex-col items-center gap-6 text-center"
            initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="flex items-center gap-3 font-display text-[28px] font-extrabold text-clear">
              <span className="inline-block h-3 w-3 rounded-full bg-clear" aria-hidden="true" />
              {t.clear}
            </div>
            <div className="flex flex-col items-center">
              <div className="font-display text-[128px] font-extrabold leading-[0.9] tracking-[-0.05em] tabular-nums">{speed === null ? '–' : <CountTo value={Math.round(speed)} />}</div>
              <div className="num text-lg text-muted">{t.you}, {t.kmh}</div>
            </div>
          </motion.div>
        )}
      </main>

      <footer className={`num flex justify-between border-t px-4 py-4 text-sm ${warn ? 'border-ink/15' : 'border-line text-muted'}`}>
        <span className="whitespace-nowrap">{msg ? `km ${msg.km.toFixed(1)}` : 'Yamuna Expressway'}</span>
        <span className="whitespace-nowrap">{t.vis} {msg ? `${msg.visibility_m} m` : '–'}</span>
      </footer>
    </div>
  )
}

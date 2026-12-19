// The phone in the test driver's car, read in a glance at speed: the speed to slow to, how far
// the stop is, and a chime then a voice. Yellow like a caution sign when stopped traffic is ahead,
// red when the driver is inside it, calm graphite when the road is clear.
import { motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { control, controlBase } from '../realtime/control'
import type { ConnectionStatus } from '../realtime/events'
import { subscribeFeed, type DriverMsg } from '../realtime/feed'
import { AlertIcon, NumberStat, Pill } from '../ui/Primitives'
import { useBlurRise } from '../ui/useBlurRise'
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
  const rise = useBlurRise()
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
  const over = warn && speed !== null && msg?.advised_kmh !== undefined ? Math.round(speed - msg.advised_kmh) : 0
  const toggleMute = () => {
    setMute((m) => {
      setMuted(!m)
      return !m
    })
  }

  return (
    <div lang={lang} className={`drv ${started ? 'drv--started' : 'drv--ready'} ${inside ? 'drv--danger' : warn ? 'drv--warning' : ''}`}>
      <header className="drv-header">
        <span className="drv-brand display">Fog Crash Shield</span>
        {!started && <SiteNav />}
        {/* the driver must be able to trust the screen: say whether warnings can reach it */}
        <span className="drv-connection num" aria-live="polite">
          <span className={`inline-block h-2 w-2 rounded-full ${status === 'live' ? 'bg-clear' : 'bg-muted'}`} aria-hidden="true" />
          <span>{status === 'live' ? t.live : t.offline}</span>
        </span>
        {started && (
          <Pill onClick={toggleMute} aria-pressed={!mute} className="drv-sound">
            {t.sound} {mute ? t.off : t.on}
          </Pill>
        )}
        <div className="drv-languages" role="group" aria-label="Warning language">
          {(['en', 'hi'] as const).map((l) => (
            <button key={l} type="button" onClick={() => switchLang(l)} aria-pressed={lang === l} aria-label={l === 'en' ? 'English' : 'हिन्दी'} lang={l}>
              {l === 'en' ? 'EN' : 'हिं'}
            </button>
          ))}
        </div>
      </header>

      <main className="drv-main">
        <p className="sr-only" aria-live="assertive" aria-atomic="true">{warn ? `${inside ? t.inZone : t.ahead}. ${t.slow} ${msg?.advised_kmh} ${t.kmh}. ${msg?.text}` : ''}</p>
        {!started ? (
          <div className="drv-intro">
            <p className="eyebrow">{lang === 'en' ? 'Yamuna Expressway / Driver' : 'यमुना एक्सप्रेसवे / चालक'}</p>
            <h1>{t.intro}</h1>
            <ul className="drv-how">
              {t.how.map((h, i) => (
                <li key={h} className="flex gap-3">
                  <span className={`mt-2 inline-block h-2 w-2 shrink-0 rounded-full ${i === 1 ? 'bg-sodium' : 'bg-muted'}`} aria-hidden="true" />
                  {h}
                </li>
              ))}
            </ul>
            <div className="drv-start-actions">
              <Pill primary onClick={begin}>
                {t.start}
              </Pill>
              <Pill
                onClick={() => {
                  unlockAudio()
                  testVoice(lang)
                }}
              >
                {t.test}
              </Pill>
            </div>
          </div>
        ) : warn ? (
          <motion.div
            key={inside ? 'inside' : 'ahead'}
            className="drv-advisory"
            {...rise}
          >
            <h1 className="drv-alert-label"><AlertIcon />{lang === 'en' ? inside ? 'DANGER · STOPPED TRAFFIC' : 'CAUTION · STOPPED TRAFFIC' : inside ? 'खतरा · रुका ट्रैफ़िक' : 'सावधान · रुका ट्रैफ़िक'}</h1>
            {inside ? (
              <div className="drv-distance"><p>{t.inZone}</p></div>
            ) : (
              <div className="drv-distance">
                <div className="drv-distance-value">
                  <NumberStat value={distanceLabel(msg?.distance_m)} />
                  <span>{t.ahead}</span>
                </div>
                {/* the stretch to the stop: the car mark moves right as the stop gets closer */}
                <div className="drv-distance-track" role="img" aria-label={`${distanceLabel(msg?.distance_m)} ${t.ahead}`}>
                  <div className="drv-track" style={{ transform: `scaleX(${approach(msg?.distance_m)})` }} />
                </div>
                <div className="num mt-2 flex justify-between text-sm text-muted">
                  <span>3 km</span>
                  <span>{t.stop}</span>
                </div>
              </div>
            )}
            <div className="drv-speeds">
              <div className="drv-advised">
                <span>{t.slow}</span>
                <NumberStat value={msg?.advised_kmh ?? '–'} animate={false} />
                <span className="num">{t.kmh}</span>
              </div>
              <div className="drv-actual">
                <span>{t.you}</span>
                <NumberStat value={speed === null ? '–' : Math.round(speed)} />
                <span className="num">{t.kmh}</span>
              </div>
              {speed !== null && <p className="drv-speed-note">{over > 5 ? `${t.slowBy} ${over} ${t.kmh}` : t.ok}</p>}
            </div>
            <p className="drv-spoken">{msg?.text}</p>
          </motion.div>
        ) : (
          <motion.div
            key="clear"
            className="drv-clear"
            {...rise}
          >
            <div className={`flex items-center gap-3 font-display text-[28px] font-extrabold ${status === 'live' ? 'text-clear' : 'text-muted'}`}>
              <span className={`inline-block h-3 w-3 rounded-full ${status === 'live' ? 'bg-clear' : 'bg-muted'}`} aria-hidden="true" />
              {status === 'live' ? t.clear : t.offline}
            </div>
            <div className="flex flex-col items-center">
              <NumberStat value={speed === null ? '–' : Math.round(speed)} />
              <div className="num text-lg text-muted">{t.you}, {t.kmh}</div>
            </div>
          </motion.div>
        )}
      </main>

      <footer className="drv-footer num">
        <span className="whitespace-nowrap">{msg ? `km ${msg.km.toFixed(1)}` : 'Yamuna Expressway'}</span>
        <span className="whitespace-nowrap">{t.vis} {msg ? `${msg.visibility_m} m` : '–'}</span>
      </footer>
    </div>
  )
}

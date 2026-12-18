// /story: the landing page. A preloader that draws the expressway, a masked headline over drifting
// fog, then one pinned scroll scene in which the driver's car rides into fog and stops in time.
// Every element is readable with JS or WebGL off; GSAP only enhances what is already there.
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import Lenis from 'lenis'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ADVISED_KMH,
  CHAPTERS,
  chapterAt,
  driverKm,
  driverSpeed,
  fogAmount,
  overview,
  FOG_FROM_KM,
  TRUCK_KM,
  truckBraking,
  visibilityM,
  ZONE_FROM_KM,
  zoneDrawn,
} from './chapters'
import { SiteNav } from '../ui/SiteNav'
import { Fog } from './Fog'
import { PHOTOS, src, srcSet } from './photos'
import { PhotoCredit } from './PhotoCredit'
import { Preloader } from './Preloader'
import type { StoryScene } from './scene3d'
import './story.css'

gsap.registerPlugin(ScrollTrigger, SplitText)

const ENTER = 'cubic-bezier(0.16,1,0.3,1)'
const STRIP_FROM = 108
const STRIP_TO = 130
const sx = (km: number) => ((km - STRIP_FROM) / (STRIP_TO - STRIP_FROM)) * 1000

const STOPS = [
  ['Traffic simulator', 'Fifty cars and trucks on both carriageways send position and speed once a second.'],
  ['Amazon Kinesis Data Streams', 'Carries every position record, in order, per car.'],
  ['AWS Lambda detector', 'Averages speed in 500 m segments over 10 s and flags a drop below 30 km/h.'],
  ['Amazon Location geofences', 'Opens a danger zone along the road, drawn back from the stop.'],
  ['Location forecast and Amazon Polly', 'Finds who will enter the zone, works out a safe speed for the visibility, and speaks it in English or Hindi.'],
  ['AWS AppSync Events', 'Pushes the zone to the control room and the warning to the driver over WebSockets.'],
  ["The driver's phone", 'Says the warning, shows the speed, buzzes. No app install, just a browser.'],
] as const

const TRACE = [
  ['02:14:07.0', 'kinesis', '50 records, shard 0'],
  ['02:14:07.2', 'detector', 'seg 126.5–127.0  avg 4 km/h'],
  ['02:14:07.3', 'location', 'geofence Z-127 opened'],
  ['02:14:07.5', 'forecast', 'driver enters in 41 s'],
  ['02:14:07.6', 'polly', '"Slow to 40"'],
] as const

export function StoryPage() {
  const [ready, setReady] = useState(false)
  const [chapter, setChapter] = useState(0)
  const runRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<StoryScene | null>(null)
  const progressRef = useRef(0)
  const [has3d, setHas3d] = useState(false)
  const onPreloaded = useCallback(() => setReady(true), [])

  // Lazy-load the 3D scene when the run section comes near the viewport.
  useEffect(() => {
    const run = runRef.current
    const canvas = canvasRef.current
    if (!run || !canvas) return
    let cancelled = false
    let started = false
    const load = () => {
      if (started) return
      started = true
      io.disconnect()
      import('./scene3d')
          .then((m) => m.createStoryScene(canvas))
          .then((s) => {
            if (cancelled) return s.dispose()
            sceneRef.current = s
            s.setProgress(progressRef.current)
            setHas3d(true)
          })
          .catch((e) => console.warn('3D scene unavailable, keeping the SVG story', e))
    }
    // Build the 3D scene (model decode, lighting, shader compile) while the visitor reads the hero,
    // not mid-scroll where it showed as a one-second freeze; scrolling near it still starts it early.
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && load(), { rootMargin: '100% 0px' })
    io.observe(run)
    const idle = (window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1200)))(load, { timeout: 2500 })
    const onResize = () => sceneRef.current?.resize()
    window.addEventListener('resize', onResize)
    return () => {
      cancelled = true
      io.disconnect()
      ;(window.cancelIdleCallback ?? window.clearTimeout)(idle)
      window.removeEventListener('resize', onResize)
      sceneRef.current?.dispose()
      sceneRef.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (!ready) return
    const run = runRef.current
    if (!run) return
    const q = gsap.utils.selector(run)
    const speedEl = q('.hud__speed-value')[0] as HTMLElement
    const kmEl = q('.hud__km-value')[0] as HTMLElement
    const visEl = q('.hud__vis-value')[0] as HTMLElement

    // Cache what apply() needs so a scroll frame never reads layout.
    const stripSvg = q('.strip svg')[0] as Element
    let stripW = stripSvg.getBoundingClientRect().width
    const ro = new ResizeObserver(() => (stripW = stripSvg.getBoundingClientRect().width))
    ro.observe(stripSvg)
    const setRoad = gsap.quickSetter(q('.strip__road'), 'clipPath')
    const setZone = gsap.quickSetter(q('.strip__zone'), 'clipPath')
    const setCarX = gsap.quickSetter(q('.strip__car'), 'x', 'px')
    const setFogStrip = gsap.quickSetter(q('.strip__fog'), 'opacity')
    const setTruck = gsap.quickSetter(q('.strip__truck'), 'opacity')
    const setFog = gsap.quickSetter(q('.run__fog'), 'opacity')
    let lastSpeed = -1
    let lastKm = ''
    let lastVis = -1

    const apply = (p: number) => {
      progressRef.current = p
      sceneRef.current?.setProgress(p)
      const v = driverSpeed(p)
      if (v !== lastSpeed) {
        lastSpeed = v
        speedEl.textContent = String(v)
        speedEl.dataset.state = v === 0 ? 'stop' : p >= 0.8 ? 'slowing' : 'cruise'
      }
      const km = driverKm(p).toFixed(1)
      if (km !== lastKm) kmEl.textContent = lastKm = km
      const vis = visibilityM(p)
      if (vis !== lastVis) visEl.textContent = String((lastVis = vis))
      const road = Math.min(1, p / 0.06)
      setRoad(`inset(0% ${((1 - road) * 100).toFixed(2)}% 0% 0%)`)
      setCarX((sx(driverKm(p)) / 1000) * stripW)
      setFogStrip(fogAmount(p))
      setTruck(truckBraking(p))
      setZone(`inset(0% 0% 0% ${((1 - zoneDrawn(p)) * 100).toFixed(2)}%)`)
      setFog(fogAmount(p) * (0.85 - overview(p) * 0.6))
      const c = chapterAt(p)
      setChapter((prev) => (prev === c ? prev : c))
    }

    const mm = gsap.matchMedia()
    mm.add(
      { motion: '(prefers-reduced-motion: no-preference)', reduce: '(prefers-reduced-motion: reduce)' },
      (ctx) => {
        if (ctx.conditions?.reduce) {
          run.classList.add('run--static')
          apply(1)
          return
        }
        // Lenis smooth scroll lives on /story only.
        const lenis = new Lenis({ lerp: 0.1 })
        lenis.on('scroll', ScrollTrigger.update)
        const tick = (t: number) => lenis.raf(t * 1000)
        gsap.ticker.add(tick)
        gsap.ticker.lagSmoothing(0)

        // Signature moment 2: masked line reveal, 70 ms stagger.
        SplitText.create('.hero__title', {
          type: 'lines',
          mask: 'lines',
          autoSplit: true,
          onSplit: (self) => gsap.from(self.lines, { yPercent: 110, duration: 0.9, stagger: 0.07, ease: ENTER }),
        })
        gsap.from('.hero__still', { scale: 1.06, opacity: 0, duration: 1.4, ease: ENTER })
        gsap.from('.hero__lede, .hero__plate, .hero__cue', { opacity: 0, duration: 0.6, delay: 0.35, stagger: 0.07, ease: ENTER })

        // Signature moment 3: one pinned scene, scrubbed.
        run.classList.add('run--pinned')
        apply(0)
        ScrollTrigger.create({
          trigger: run,
          start: 'top top',
          end: () => `+=${window.innerHeight * 5}`,
          pin: true,
          scrub: true,
          onUpdate: (self) => apply(self.progress),
          invalidateOnRefresh: true,
        })
        ScrollTrigger.refresh()
        return () => {
          gsap.ticker.remove(tick)
          lenis.destroy()
          run.classList.remove('run--pinned')
        }
      },
    )
    return () => {
      ro.disconnect()
      mm.revert()
    }
  }, [ready])

  const ch = CHAPTERS[chapter]

  return (
    <div className="story">
      <Preloader onDone={onPreloaded} />

      <header className="topbar">
        <Link to="/story" className="topbar__mark display">Fog Crash Shield</Link>
        <SiteNav />
      </header>

      <section className="hero">
        <img
          className="hero__still"
          src="/story/hero-km110.jpg"
          srcSet="/story/hero-km110-960.jpg 960w, /story/hero-km110.jpg 1920w"
          sizes="100vw"
          alt=""
          aria-hidden="true"
          fetchPriority="high"
          decoding="async"
        />
        <img
          className="hero__photo"
          src={src(PHOTOS.highway, 1600)}
          srcSet={srcSet(PHOTOS.highway)}
          sizes="100vw"
          alt=""
          aria-hidden="true"
          fetchPriority="high"
          decoding="async"
          onError={(e) => (e.currentTarget.style.display = 'none')}
        />
        <div className="hero__scrim" aria-hidden="true" />
        <Fog className="hero__fog" />
        <div className="hero__grid">
          <p className="hero__plate num">
            <span>Yamuna Expressway</span>
            <span>km 127</span>
            <span className="hero__plate-time">02:14 IST</span>
            <span className="hero__plate-hot">vis 40 m</span>
          </p>
          <h1 className="hero__title">Fog hides the stop ahead. We say it out loud, in time.</h1>
          <p className="hero__lede">
            Fog Crash Shield watches traffic on the Yamuna Expressway through AWS. When cars stop dead inside fog, the driver
            behind hears a warning and a safe speed, seconds before the fog would show them anything.
          </p>
          <div className="hero__cues">
            <a className="hero__cue num" href="#run">Scroll to drive · km 110</a>
            <a className="hero__skip num" href="#how">Skip the drive</a>
          </div>
        </div>
        <PhotoCredit p={PHOTOS.highway} className="hero__credit" />
        <div className="hero__vms num" aria-label="Message sign: fog ahead, slow to 40">
          <span>FOG AHEAD</span>
          <span>SLOW {ADVISED_KMH}</span>
        </div>
      </section>

      <section id="run" ref={runRef} className={`run ${has3d ? 'run--3d' : ''}`} aria-label="The run, km 110 to km 127">
        <canvas ref={canvasRef} className="run__canvas" aria-hidden="true" />
        <Fog className="run__fog" />

        <div className="hud num" aria-hidden="true">
          <div className="hud__cell">
            <span className="hud__label">chapter</span>
            <span className="hud__value">
              0{chapter + 1}<span className="hud__dim"> / 05</span>
            </span>
          </div>
          <div className="hud__cell">
            <span className="hud__label">km</span>
            <span className="hud__value hud__km-value">110.0</span>
          </div>
          <div className="hud__cell">
            <span className="hud__label">visibility m</span>
            <span className="hud__value hud__vis-value">1000</span>
          </div>
          <div className="hud__speed">
            <span className="hud__speed-value" data-state="cruise">90</span>
            <span className="hud__label">km/h</span>
          </div>
        </div>

        <div className="chapters">
          <ol className="chapters__all">
            {CHAPTERS.map((c) => (
              <li key={c.n} className="chapter">
                <ChapterBody c={c} />
              </li>
            ))}
          </ol>
          <div className="chapters__live" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={ch.n}
                className="chapter"
                initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.6, ease: [0.16, 1, 0.3, 1] } }}
                exit={{ opacity: 0, transition: { duration: 0.15, ease: [0.7, 0, 0.84, 0] } }}
              >
                <ChapterBody c={ch} />
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* the last chapter shows what the driver's phone says at that moment */}
        <AnimatePresence>
          {chapter === CHAPTERS.length - 1 && (
            <motion.div
              className="drv-mini"
              aria-hidden="true"
              initial={{ opacity: 0, y: 24, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            >
              <span className="drv-mini__lead">Driver's phone · Slow to</span>
              <span className="drv-mini__num">40</span>
              <span className="drv-mini__unit num">km/h</span>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="strip" aria-hidden="true">
          <svg viewBox="0 -28 1000 64" preserveAspectRatio="none">
            <rect className="strip__fog" x={sx(FOG_FROM_KM)} y={-10} width={sx(STRIP_TO) - sx(FOG_FROM_KM)} height={20} />
            <line className="strip__road" x1={0} x2={1000} y1={0} y2={0} />
            <rect className="strip__zone" x={sx(ZONE_FROM_KM)} y={-4} width={sx(TRUCK_KM) - sx(ZONE_FROM_KM)} height={8} />
            <rect className="strip__truck" x={sx(TRUCK_KM) - 4} y={-8} width={8} height={16} />
          </svg>
          <div className="strip__ticks num">
            {[110, 115, 120, 125, 127, 130].map((k) => (
              <span key={k} style={{ left: `${sx(k) / 10}%` }} className={k === 127 ? 'is-stop' : k === 125 || k === 115 ? 'is-minor' : ''}>
                {k}
              </span>
            ))}
          </div>
          <span className="strip__car" />
        </div>
      </section>

      <section id="how" className="sight" aria-labelledby="sight-title">
        <figure className="sight__lead">
          <img src={src(PHOTOS.truck, 1600)} srcSet={srcSet(PHOTOS.truck)} sizes="(min-width: 768px) 62vw, 100vw" alt={PHOTOS.truck.alt} loading="lazy" decoding="async" />
          <figcaption>
            <span className="num">What the driver gets: two lights, already close.</span>
            <PhotoCredit p={PHOTOS.truck} />
          </figcaption>
        </figure>
        <div className="sight__text">
          <h2 id="sight-title">Forty metres is under two seconds.</h2>
          <p>
            At 90 km/h a car covers 25 m every second. In 40 m of fog the driver sees the truck 1.6 s before reaching it. A
            car needs about 117 m to stop from that speed, counting the second and a half it takes to react.
          </p>
          <p className="sight__math num">
            <span>see 40 m</span>
            <span>stop 117 m</span>
            <span className="sight__gap">short by 77 m</span>
          </p>
          <p>The warning has to arrive before the eyes can help. That is the whole job.</p>
        </div>
        <figure className="sight__aside">
          <img src={src(PHOTOS.street, 1080)} srcSet={srcSet(PHOTOS.street, [640, 1080, 1600])} sizes="(min-width: 768px) 30vw, 100vw" alt={PHOTOS.street.alt} loading="lazy" decoding="async" />
          <figcaption>
            <PhotoCredit p={PHOTOS.street} />
          </figcaption>
        </figure>
      </section>

      <section className="route">
        <div className="route__head">
          <h2>How the warning travels.</h2>
          <p>From a car braking in fog to a voice in the next driver&rsquo;s car, through seven stops on AWS in ap-south-1.</p>
        </div>
        <ol className="route__list">
          {STOPS.map(([name, text], i) => (
            <li key={name}>
              <span className="route__n num">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3>{name}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="exits">
        <h2>Take an exit.</h2>
        <Link to="/" className="exit">
          <span className="exit__n num">Exit 1</span>
          <span className="exit__name display">Control room</span>
          <span className="exit__text">The live map: every car coloured by speed, the fog stretch, danger zones and the AWS pipeline as it fires.</span>
          <span className="exit__arrow" aria-hidden="true">→</span>
        </Link>
        <Link to="/drive" className="exit">
          <span className="exit__n num">Exit 2</span>
          <span className="exit__name display">Driver screen</span>
          <span className="exit__text">Open it on a phone. One number, one ring, one voice. English or Hindi.</span>
          <span className="exit__arrow" aria-hidden="true">→</span>
        </Link>
      </section>

      <footer className="foot">
        <span>Team CodeVerse · Winter Hacks 2026</span>
        <span>Built on AWS, region ap-south-1 · Models made in Blender · Type: Overpass, IBM Plex</span>
        <span className="foot__credits">
          Photographs on Unsplash by{' '}
          {Object.values(PHOTOS).map((p, i, all) => (
            <span key={p.user}>
              <a href={`https://unsplash.com/@${p.user}?utm_source=fog_crash_shield&utm_medium=referral`} target="_blank" rel="noreferrer">{p.name}</a>
              {i < all.length - 2 ? ', ' : i === all.length - 2 ? ' and ' : '.'}
            </span>
          ))}
        </span>
      </footer>
    </div>
  )
}

function ChapterBody({ c }: { c: (typeof CHAPTERS)[number] }) {
  return (
    <>
      <p className="chapter__km num">
        {String(c.n).padStart(2, '0')} · km {c.km}
      </p>
      <h2 className="chapter__title">{c.title}</h2>
      <p className="chapter__body">{c.body}</p>
      {c.n === 4 && (
        <ol className="trace num">
          {TRACE.map(([t, who, what]) => (
            <li key={t}>
              <span>{t}</span> <span className="trace__who">{who}</span> <span>{what}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  )
}

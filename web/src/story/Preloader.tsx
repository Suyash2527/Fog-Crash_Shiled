// Signature moment 1: the expressway draws from Greater Noida to Agra while a monospace feed
// lists km markers, all inside 1.2 s. Revealed with clip-path only. Skipped under reduced motion.
import { gsap } from 'gsap'
import { useLayoutEffect, useRef, useState } from 'react'
import { KM_POINTS, ROAD_D, ROAD_LENGTH_KM, ROAD_VIEWBOX } from './roadPath'

const FEED = ['km 000  zero point, greater noida', 'km 040  jewar', 'km 080  tappal', 'km 110  mathura', 'km 127  visibility 40 m', `km ${Math.round(ROAD_LENGTH_KM)}  agra`]

export function Preloader({ onDone }: { onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  const [gone, setGone] = useState(false)

  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const mm = gsap.matchMedia()
    const finish = () => {
      setGone(true)
      onDone()
    }
    mm.add(
      { motion: '(prefers-reduced-motion: no-preference)', reduce: '(prefers-reduced-motion: reduce)' },
      (ctx) => {
        if (ctx.conditions?.reduce) {
          finish()
          return
        }
        const tl = gsap.timeline({ onComplete: finish })
        tl.fromTo(el.querySelector('.pre__road'), { clipPath: 'inset(0% 0% 100% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.8, ease: 'cubic-bezier(0.65,0,0.35,1)' }, 0)
          .fromTo(el.querySelectorAll('.pre__feed li'), { opacity: 0 }, { opacity: 1, duration: 0.01, stagger: 0.13 }, 0.02)
          .fromTo(el.querySelector('.pre__pin'), { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.18, ease: 'cubic-bezier(0.16,1,0.3,1)' }, 0.62)
          .to(el, { clipPath: 'inset(0% 0% 100% 0%)', duration: 0.32, ease: 'cubic-bezier(0.7,0,0.84,0)' }, 0.86)
      },
      el,
    )
    return () => mm.revert()
  }, [onDone])

  if (gone) return null
  const [px, py] = KM_POINTS[127]
  return (
    <div ref={root} className="pre" role="presentation" aria-hidden="true">
      <ol className="pre__feed num">
        {FEED.map((l) => (
          <li key={l} className={l.includes('visibility') ? 'is-hot' : ''}>{l}</li>
        ))}
      </ol>
      <svg className="pre__map" viewBox={ROAD_VIEWBOX} preserveAspectRatio="xMidYMid meet">
        <path className="pre__road" d={ROAD_D} />
        <circle className="pre__pin" cx={px} cy={py} r={26} />
      </svg>
    </div>
  )
}

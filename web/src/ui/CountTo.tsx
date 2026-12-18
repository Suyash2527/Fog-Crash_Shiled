// A number that counts to each new value instead of jumping, so a change is seen, not missed.
import { animate } from 'motion'
import { useEffect, useRef } from 'react'

export function CountTo({ value }: { value: number }) {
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


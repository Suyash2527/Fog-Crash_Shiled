// Drifting fog: two large tiles of value noise, painted once into a canvas, then moved only with
// transform by GSAP. Under reduced motion they stay put and read as a static tint.
import { gsap } from 'gsap'
import { useEffect, useRef } from 'react'

function noiseTile(size: number, cell: number, seed: number): string {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  if (!g) return ''
  const n = size / cell
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const grid = Array.from({ length: n * n }, rnd)
  const at = (x: number, y: number) => grid[((y + n) % n) * n + ((x + n) % n)]
  const img = g.createImageData(size, size)
  const smooth = (t: number) => t * t * (3 - 2 * t)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = x / cell
      const gy = y / cell
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      const tx = smooth(gx - x0)
      const ty = smooth(gy - y0)
      const v = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
      const i = (y * size + x) * 4
      img.data[i] = 205
      img.data[i + 1] = 212
      img.data[i + 2] = 220
      img.data[i + 3] = Math.round(Math.pow(v, 1.6) * 120)
    }
  }
  g.putImageData(img, 0, 0)
  return c.toDataURL()
}

export function Fog({ className = '', density = 1 }: { className?: string; density?: number }) {
  const a = useRef<HTMLDivElement>(null)
  const b = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!a.current || !b.current) return
    a.current.style.backgroundImage = `url(${noiseTile(256, 128, 7)})`
    b.current.style.backgroundImage = `url(${noiseTile(256, 64, 19)})`
    const mm = gsap.matchMedia()
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      // Each layer is one tile wider than the frame, so a one-tile move loops without a seam.
      gsap.fromTo(a.current, { x: 0 }, { x: -1024, duration: 90, ease: 'none', repeat: -1 })
      gsap.fromTo(b.current, { x: -512, y: 0 }, { x: 0, y: -32, duration: 48, ease: 'none', repeat: -1, yoyo: true })
    })
    return () => mm.revert()
  }, [])

  return (
    <div className={`fog ${className}`} aria-hidden="true" style={{ opacity: density }}>
      <div ref={a} className="fog__layer fog__layer--slow" />
      <div ref={b} className="fog__layer fog__layer--fast" />
    </div>
  )
}

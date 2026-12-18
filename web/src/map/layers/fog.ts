// Fog: a canvas of slow drifting value noise, masked to the fog stretch of the road.
// Its density follows visibility (thicker fog = lower visibility). Reduced motion: a static tint.
import type { Map as MlMap } from 'maplibre-gl'
import type { RoadLine } from '../road'

export interface FogSpec {
  km_from: number
  km_to: number
  visibility_m: number
}
export const DEFAULT_FOG: FogSpec = { km_from: 120, km_to: 135, visibility_m: 40 }

const SCALE = 0.5 // render at half resolution: fog is soft anyway
const CORRIDOR_M = 2200 // typical width of the fog bank around the road; puffs vary around it
const ANCHOR: [number, number] = [77.75, 27.75] // fixed ground point the fog texture is pinned to

/** Smooth 1D value noise in 0..1, for the bank's uneven width. */
function wobble(x: number): number {
  const i = Math.floor(x)
  const f = x - i
  const h = (n: number) => {
    const v = Math.sin(n * 127.1 + 311.7) * 43758.5453
    return v - Math.floor(v)
  }
  const u = f * f * (3 - 2 * f)
  return h(i) * (1 - u) + h(i + 1) * u
}

/** 40 m reads as thick fog, 200 m as light haze. */
export function fogDensity(visibility_m: number): number {
  const v = Math.min(Math.max(visibility_m, 20), 1000)
  return Math.max(0.12, Math.min(0.8, 0.8 - (Math.log(v / 20) / Math.log(1000 / 20)) * 0.68))
}

function noiseTile(size: number, cells: number, seed: number): HTMLCanvasElement {
  // Seamless fractal value noise: smoothstep-interpolated lattices that wrap at the tile edge,
  // three octaves summed, so the wisps tile with no seams and no square cells.
  let s = seed
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const octaves = [cells, cells * 2, cells * 4].map((n) => ({ n, v: Float32Array.from({ length: n * n }, rand) }))
  const tile = document.createElement('canvas')
  tile.width = tile.height = size
  const ctx = tile.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const sm = (t: number) => t * t * (3 - 2 * t)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0
      let amp = 0.6
      for (const { n, v } of octaves) {
        const fx = (x / size) * n
        const fy = (y / size) * n
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const x1 = (x0 + 1) % n
        const y1 = (y0 + 1) % n
        const tx = sm(fx - x0)
        const ty = sm(fy - y0)
        const top = v[y0 * n + x0] * (1 - tx) + v[y0 * n + x1] * tx
        const bot = v[y1 * n + x0] * (1 - tx) + v[y1 * n + x1] * tx
        sum += (top * (1 - ty) + bot * ty) * amp
        amp *= 0.5
      }
      const i = (y * size + x) * 4
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255
      img.data[i + 3] = Math.max(0, Math.min(255, Math.round((sum / 1.05 - 0.25) * 1.6 * 255)))
    }
  }
  ctx.putImageData(img, 0, 0)
  return tile
}

export class FogLayer {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private patterns: CanvasPattern[]
  private raf = 0
  private t0 = performance.now()
  private spec: FogSpec = DEFAULT_FOG
  private reduced: boolean
  private map: MlMap
  private road: RoadLine
  private onRender = () => this.reduced && this.draw(0)

  constructor(map: MlMap, road: RoadLine) {
    this.map = map
    this.road = road
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'fog-canvas'
    this.canvas.setAttribute('aria-hidden', 'true')
    map.getCanvasContainer().appendChild(this.canvas)
    this.ctx = this.canvas.getContext('2d')!
    this.patterns = [noiseTile(192, 4, 11), noiseTile(192, 7, 29)].map((t) => this.ctx.createPattern(t, 'repeat')!)
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    map.on('render', this.onRender)
    map.on('resize', () => this.resize())
    this.resize()
    if (!this.reduced) this.loop()
  }

  set(spec: FogSpec) {
    this.spec = spec
    if (this.reduced) this.draw(0)
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.map.getContainer()
    this.canvas.width = Math.max(1, Math.round(w * SCALE))
    this.canvas.height = Math.max(1, Math.round(h * SCALE))
  }

  private loop = () => {
    this.draw((performance.now() - this.t0) / 1000)
    this.raf = requestAnimationFrame(this.loop)
  }

  private draw(t: number) {
    const { ctx, canvas, map, spec } = this
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const zoom = map.getZoom()
    const lat = (map.getCenter().lat * Math.PI) / 180
    const mPerPx = (78271.517 * Math.cos(lat)) / 2 ** zoom // metres per CSS px (512 px tiles)
    const corridor = Math.max(10, (CORRIDOR_M / mPerPx) * SCALE)
    const density = fogDensity(spec.visibility_m)

    // 1. The bank: soft overlapping puffs along the road. Their size wanders with distance and,
    //    slowly, with time, so the edge is uneven and breathes instead of being a clean band.
    //    It thins out over 3 km past each end rather than stopping at a line.
    const from = spec.km_from - 3
    const to = spec.km_to + 3
    const stepKm = 0.4 // puffs are 1 to 3 km across, so 400 m apart always overlap
    for (let km = from; km <= to; km += stepKm) {
      const edge = Math.min(1, (km - from) / 3, (to - km) / 3)
      if (edge <= 0) continue
      const taper = edge * edge * (3 - 2 * edge)
      const n = wobble(km * 0.9 + t * 0.015) * 0.6 + wobble(km * 3.1 - t * 0.03 + 40) * 0.4
      const r = corridor * (0.45 + 1.1 * n)
      const p = map.project(this.road.pointAt(km))
      // Push puffs a little off the road on either side, as fog lies over the fields too.
      const side = (wobble(km * 2.3 + 90) - 0.5) * corridor * 0.9
      const x = p.x * SCALE + side
      const y = p.y * SCALE - side * 0.4
      if (x < -r || y < -r || x > canvas.width + r || y > canvas.height + r) continue
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      const a = 0.16 * density * taper
      g.addColorStop(0, `rgba(196,204,212,${a})`)
      g.addColorStop(0.55, `rgba(196,204,212,${a * 0.55})`)
      g.addColorStop(1, 'rgba(196,204,212,0)')
      ctx.fillStyle = g
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
    }

    // 2. Texture tied to the ground: billows and wisps scale and pan with the map, and drift on a
    //    light wind (about 1.5 m/s from the north-west), so the fog stays put when you pan.
    const origin = map.project(ANCHOR)
    const ground = (metres: number) => (metres / mPerPx) * SCALE
    const wind = t * 1.5
    const layer = (pat: CanvasPattern, tileM: number, dx: number, dy: number, alpha: number, op: GlobalCompositeOperation) => {
      const k = ground(tileM) / 256
      pat.setTransform(new DOMMatrix().translate(origin.x * SCALE + ground(dx), origin.y * SCALE + ground(dy)).scale(k))
      ctx.globalCompositeOperation = op
      ctx.globalAlpha = alpha
      ctx.fillStyle = pat
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    layer(this.patterns[0], 9000, wind, wind * 0.6, 0.6, 'destination-out') // large billows: clear gaps
    layer(this.patterns[1], 2600, -wind * 1.7, wind * 0.9, 0.35, 'destination-out') // smaller wisps

    // 3. Sodium lamps along the road glow through the fog as a warm haze.
    const pts = this.road.slice(spec.km_from, spec.km_to).map((p) => map.project(p))
    if (pts.length > 1) {
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = 1
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x * SCALE, p.y * SCALE) : ctx.moveTo(p.x * SCALE, p.y * SCALE)))
      for (const [w, a] of [[0.5, 0.05], [0.22, 0.07]] as const) {
        ctx.lineWidth = Math.max(2, corridor * w)
        ctx.strokeStyle = `rgba(242,163,58,${a * density})`
        ctx.stroke()
      }
    }
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.map.off('render', this.onRender)
    this.canvas.remove()
  }
}

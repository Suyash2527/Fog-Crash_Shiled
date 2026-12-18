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
const CORRIDOR_M = 1100 // visual width of the fog bank around the road

/** 40 m reads as thick fog, 200 m as light haze. */
export function fogDensity(visibility_m: number): number {
  const v = Math.min(Math.max(visibility_m, 20), 1000)
  return Math.max(0.12, Math.min(0.8, 0.8 - (Math.log(v / 20) / Math.log(1000 / 20)) * 0.68))
}

function noiseTile(size: number, cells: number, seed: number): HTMLCanvasElement {
  // Random cells, tiled 3x3 and smoothed when scaled up, cropped to the centre, so it repeats without a visible edge.
  let s = seed
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const small = document.createElement('canvas')
  small.width = small.height = cells
  const sctx = small.getContext('2d')!
  const img = sctx.createImageData(cells, cells)
  for (let i = 0; i < cells * cells; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255
    img.data[i * 4 + 3] = Math.floor(rand() * 255)
  }
  sctx.putImageData(img, 0, 0)
  const big = document.createElement('canvas')
  big.width = big.height = size * 3
  const bctx = big.getContext('2d')!
  bctx.imageSmoothingEnabled = true
  bctx.imageSmoothingQuality = 'high'
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) bctx.drawImage(small, x * size, y * size, size, size)
  const tile = document.createElement('canvas')
  tile.width = tile.height = size
  tile.getContext('2d')!.drawImage(big, size, size, size, size, 0, 0, size, size)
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
    this.patterns = [noiseTile(256, 7, 11), noiseTile(256, 13, 29)].map((t) => this.ctx.createPattern(t, 'repeat')!)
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
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const pts = this.road.slice(spec.km_from, spec.km_to).map((p) => map.project(p))
    if (pts.length < 2) return
    const lat = (map.getCenter().lat * Math.PI) / 180
    const mPerPx = (78271.517 * Math.cos(lat)) / 2 ** map.getZoom() // metres per CSS px (512 px tiles)
    const corridor = Math.max(18, (CORRIDOR_M / mPerPx) * SCALE)
    const density = fogDensity(spec.visibility_m)

    // 1. Soft mask: stacked translucent strokes, widest first, so the bank fades at its edges.
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x * SCALE, p.y * SCALE) : ctx.moveTo(p.x * SCALE, p.y * SCALE)))
    for (const k of [1.6, 1.25, 1.0, 0.75, 0.5]) {
      ctx.lineWidth = corridor * k
      ctx.strokeStyle = `rgba(200,210,220,${0.22 * density})`
      ctx.stroke()
    }
    // 2. Modulate by two noise layers drifting at different speeds and scales.
    ctx.globalCompositeOperation = 'destination-out'
    const drift = (p: CanvasPattern, sx: number, sy: number, scale: number, alpha: number) => {
      p.setTransform(new DOMMatrix().translate(t * sx, t * sy).scale(scale))
      ctx.globalAlpha = alpha
      ctx.fillStyle = p
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    drift(this.patterns[0], 6, 2.5, 2.2, 0.55)
    drift(this.patterns[1], -9, 4, 1.1, 0.35)
    ctx.globalAlpha = 1
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.map.off('render', this.onRender)
    this.canvas.remove()
  }
}

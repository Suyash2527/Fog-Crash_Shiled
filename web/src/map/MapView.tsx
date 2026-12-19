import 'maplibre-gl/dist/maplibre-gl.css'
import * as maplibregl from 'maplibre-gl'
// MapLibre 6 looks for its worker next to its own module file, which a production build does not
// emit. Ship the (self-contained) worker as an asset and point MapLibre at it.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useRef } from 'react'
import { CarsLayer, type CarsEvent } from './layers/cars'
import { DEFAULT_FOG, FogLayer, type FogSpec } from './layers/fog'
import { ZonesLayer } from './layers/zones'
import type { ZoneMsg } from '../realtime/feed'
import { RoadLine } from './road'

const REGION = import.meta.env.VITE_AWS_REGION ?? 'ap-south-1'
const KEY = import.meta.env.VITE_MAPS_API_KEY as string | undefined

export function styleUrl(key: string, region = REGION) {
  return `https://maps.geo.${region}.amazonaws.com/v2/styles/Monochrome/descriptor?key=${key}&color-scheme=Dark`
}

// Without a maps key (before the first deploy) use CARTO's free Dark Matter basemap, built on
// OpenStreetMap: real towns, roads and the Yamuna, in neutral greys so our colours carry the meaning.
// If it cannot load (offline), fall back to a plain dark canvas so the live layers still work.
const CARTO_DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'

async function baseStyle(): Promise<string | maplibregl.StyleSpecification> {
  if (KEY) return styleUrl(KEY)
  try {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 4000)
    const res = await fetch(CARTO_DARK, { signal: ctl.signal })
    clearTimeout(timer)
    if (!res.ok) throw new Error(String(res.status))
    return (await res.json()) as maplibregl.StyleSpecification
  } catch {
    return FALLBACK_STYLE
  }
}

maplibregl.setWorkerUrl(new URL(workerUrl, location.href).href)

const FALLBACK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#121314' } }],
}

export interface MapApi {
  push: (ev: CarsEvent) => void
  flyToKm: (km: number, zoom?: number) => void
  overview: () => void
  setFog: (fog: FogSpec) => void
  follow: (carId: string | null) => void
  clear: () => void
  zone: (z: ZoneMsg) => void
}

function el(className: string, html: string) {
  const d = document.createElement('div')
  d.className = className
  d.innerHTML = html
  return d
}

export function MapView({ onReady }: { onReady: (api: MapApi) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const ready = useRef(onReady)
  ready.current = onReady

  useEffect(() => {
    if (!ref.current) return
    let cars: CarsLayer | undefined
    let fog: FogLayer | undefined
    let zones: ZonesLayer | undefined
    let following: string | null = null
    let followZoom = 14.5
    let followTimer = 0
    const markers: maplibregl.Marker[] = []
    let disposed = false
    let mapRef: maplibregl.Map | undefined

    // Load the basemap style and our road together, so the camera opens on the real road.
    const roadData = fetch('/road.geojson').then((r) => r.json())
    void Promise.all([baseStyle(), roadData]).then(([style, data]) => {
      if (disposed || !ref.current) return
      const road0 = RoadLine.fromGeoJSON(data)
      const map = (mapRef = new maplibregl.Map({
        container: ref.current,
        style,
        center: road0.pointAt(128),
        zoom: 11.6,
        attributionControl: { compact: true },
        fadeDuration: 0,
      }))
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')

      map.on('load', async () => {
        if (disposed) return
        const road = road0
        map.resize()
        map.addSource('fcs-road', { type: 'geojson', data })
        map.addLayer({
          id: 'fcs-road-casing', type: 'line', source: 'fcs-road',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#1A2028', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 9, 3, 13, 14, 16, 60] },
        })
        map.addLayer({
          id: 'fcs-road', type: 'line', source: 'fcs-road',
          layout: { 'line-join': 'round', 'line-cap': 'butt' },
          paint: { 'line-color': '#323B46', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 15, 1.5], 'line-dasharray': [6, 6] },
        })
        fog = new FogLayer(map, road)

        for (let km = 100; km <= 150; km += 5) {
          markers.push(
            new maplibregl.Marker({ element: el('num km-label', `km ${km}`), anchor: 'left', offset: [16, 0] })
              .setLngLat(road.pointAt(km))
              .addTo(map),
          )
        }
        const fogLabel = el('fog-label', '')
        const fogMarker = new maplibregl.Marker({ element: fogLabel, anchor: 'right', offset: [-28, 0] })
          .setLngLat(road.pointAt(DEFAULT_FOG.km_to))
          .addTo(map)
        markers.push(fogMarker)
        const setFog = (f: FogSpec) => {
          fog?.set(f)
          fogLabel.innerHTML = `<span>FOG</span><span class="num">${f.visibility_m} m visibility · km ${f.km_from}–${f.km_to}</span>`
          fogMarker.setLngLat(road.pointAt(f.km_from + (f.km_to - f.km_from) * 0.75))
          document.querySelectorAll<HTMLElement>('.km-label').forEach((m) => {
            const km = Number(m.textContent?.replace('km ', ''))
            m.classList.toggle('km-label--hot', km >= f.km_from && km <= f.km_to)
          })
        }
        setFog(DEFAULT_FOG)

        zones = new ZonesLayer(map)
        cars = new CarsLayer(map)
        // Stop following as soon as the user takes the camera.
        map.on('dragstart', () => (following = null))
        const followLoop = () => {
          if (following) {
            const p = cars?.positionOf(following)
            if (p) {
              // Glide onto the car, then stay locked on it.
              const c = map.getCenter()
              const z = map.getZoom()
              map.jumpTo({ center: [c.lng + (p[0] - c.lng) * 0.35, c.lat + (p[1] - c.lat) * 0.35], zoom: z + (followZoom - z) * 0.12 })
            }
          }
          followTimer = requestAnimationFrame(followLoop)
        }
        followTimer = requestAnimationFrame(followLoop)

        ready.current({
          push: (ev) => cars?.update(ev),
          flyToKm: (km, zoom = 14) => {
            following = null
            map.flyTo({ center: road.pointAt(km), zoom, duration: 900, essential: false })
          },
          overview: () => {
            following = null
            map.flyTo({ center: road.pointAt(128), zoom: 11.6, duration: 900, essential: false })
          },
          setFog,
          follow: (id) => {
            following = id
            followZoom = Math.max(map.getZoom(), 14.5)
          },
          clear: () => {
            cars?.clear()
            zones?.clear()
          },
          zone: (z) => zones?.apply(z),
        })
      })
    })
    return () => {
      disposed = true
      cancelAnimationFrame(followTimer)
      markers.forEach((m) => m.remove())
      cars?.destroy()
      zones?.destroy()
      fog?.destroy()
      mapRef?.remove()
    }
  }, [])

  // MapLibre's own CSS makes its container position: relative, so the sizing lives on a wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={ref} className="h-full w-full" aria-label="Live map of the Yamuna Expressway" role="region" />
    </div>
  )
}

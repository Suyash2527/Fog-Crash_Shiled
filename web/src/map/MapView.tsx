import 'maplibre-gl/dist/maplibre-gl.css'
import * as maplibregl from 'maplibre-gl'
import { useEffect, useRef } from 'react'
import { CarsLayer, type CarsEvent } from './layers/cars'
import { addFog, FOG } from './layers/fog'
import { RoadLine } from './road'

const REGION = import.meta.env.VITE_AWS_REGION ?? 'ap-south-1'
const KEY = import.meta.env.VITE_MAPS_API_KEY as string | undefined

export function styleUrl(key: string, region = REGION) {
  return `https://maps.geo.${region}.amazonaws.com/v2/styles/Monochrome/descriptor?key=${key}&color-scheme=Dark`
}

// Without a maps key (before the first deploy) fall back to a plain dark canvas.
const FALLBACK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0B0F14' } }],
}

export interface MapApi {
  push: (ev: CarsEvent) => void
  flyToKm: (km: number, zoom?: number) => void
}

function kmLabel(km: number, emphasis = false) {
  const el = document.createElement('div')
  el.className = `num km-label${emphasis ? ' km-label--hot' : ''}`
  el.textContent = `km ${km}`
  return el
}

export function MapView({ onReady }: { onReady: (api: MapApi) => void }) {
  const el = useRef<HTMLDivElement>(null)
  const ready = useRef(onReady)
  ready.current = onReady

  useEffect(() => {
    if (!el.current) return
    const map = new maplibregl.Map({
      container: el.current,
      style: KEY ? styleUrl(KEY) : FALLBACK_STYLE,
      center: [77.95, 27.35],
      zoom: 11.6,
      attributionControl: { compact: true },
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')
    let cars: CarsLayer | undefined
    const markers: maplibregl.Marker[] = []
    let disposed = false

    map.on('load', async () => {
      const data = await (await fetch('/road.geojson')).json()
      if (disposed) return
      const road = RoadLine.fromGeoJSON(data)
      map.addSource('fcs-road', { type: 'geojson', data })
      addFog(map, road)
      map.addLayer({
        id: 'fcs-road-casing', type: 'line', source: 'fcs-road',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1E252E', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 9, 3, 13, 14, 16, 60] },
      })
      map.addLayer({
        id: 'fcs-road', type: 'line', source: 'fcs-road',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#2B333D', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 15, 1.5], 'line-dasharray': [6, 6] },
      })
      for (let km = 100; km <= 150; km += 5) {
        const hot = km === 125 || km === 130
        markers.push(new maplibregl.Marker({ element: kmLabel(km, hot), anchor: 'left', offset: [14, 0] }).setLngLat(road.pointAt(km)).addTo(map))
      }
      const fogLabel = document.createElement('div')
      fogLabel.className = 'fog-label'
      fogLabel.innerHTML = `<span>FOG</span><span class="num">${FOG.visibilityM} m visibility · km ${FOG.kmFrom}–${FOG.kmTo}</span>`
      markers.push(new maplibregl.Marker({ element: fogLabel, anchor: 'right', offset: [-24, 0] }).setLngLat(road.pointAt(133)).addTo(map))

      cars = new CarsLayer(map)
      ready.current({
        push: (ev) => cars?.update(ev),
        flyToKm: (km, zoom = 13.5) => map.flyTo({ center: road.pointAt(km), zoom, duration: 900, essential: true }),
      })
    })
    return () => {
      disposed = true
      markers.forEach((m) => m.remove())
      cars?.destroy()
      map.remove()
    }
  }, [])

  // MapLibre's own CSS makes its container position: relative, so the sizing lives on a wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={el} className="h-full w-full" aria-label="Live map of the Yamuna Expressway" role="region" />
    </div>
  )
}

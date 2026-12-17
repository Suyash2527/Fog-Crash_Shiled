// Phase 1: a static fog band along the fog stretch (km 120 to 135). Phase 4 animates it.
import type { Map as MlMap } from 'maplibre-gl'
import type { RoadLine } from '../road'

export const FOG = { kmFrom: 120, kmTo: 135, visibilityM: 40 }

export function addFog(map: MlMap, road: RoadLine, beforeId?: string) {
  map.addSource('fcs-fog', {
    type: 'geojson',
    data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: road.slice(FOG.kmFrom, FOG.kmTo) } },
  })
  const width = ['interpolate', ['exponential', 2], ['zoom'], 9, 14, 12, 70, 15, 520] as never
  map.addLayer(
    { id: 'fcs-fog-halo', type: 'line', source: 'fcs-fog', layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#C8D2DC', 'line-opacity': 0.11, 'line-width': width, 'line-blur': ['interpolate', ['linear'], ['zoom'], 9, 10, 15, 200] as never } },
    beforeId,
  )
  map.addLayer(
    { id: 'fcs-fog-core', type: 'line', source: 'fcs-fog', layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#C8D2DC', 'line-opacity': 0.09, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 9, 6, 12, 30, 15, 220] as never, 'line-blur': 8 } },
    beforeId,
  )
}

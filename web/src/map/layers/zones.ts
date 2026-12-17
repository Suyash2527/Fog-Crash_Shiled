// Danger zones: the carriageway polygons the hazard Lambda puts in the geofence collection.
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import type { FeatureCollection, Polygon } from 'geojson'
import type { ZoneMsg } from '../../realtime/feed'

const SOURCE = 'fcs-zones'

export function zonesCollection(zones: Map<string, ZoneMsg>): FeatureCollection<Polygon> {
  return {
    type: 'FeatureCollection',
    features: [...zones.values()]
      .filter((z) => z.polygon && z.polygon.length > 3)
      .map((z) => ({
        type: 'Feature' as const,
        id: z.zone_id,
        properties: { zone_id: z.zone_id, dir: z.dir },
        geometry: { type: 'Polygon' as const, coordinates: [z.polygon as [number, number][]] },
      })),
  }
}

export class ZonesLayer {
  private zones = new Map<string, ZoneMsg>()
  private map: MlMap

  constructor(map: MlMap, beforeId?: string) {
    this.map = map
    map.addSource(SOURCE, { type: 'geojson', data: zonesCollection(this.zones) })
    map.addLayer({ id: 'fcs-zones-fill', type: 'fill', source: SOURCE, paint: { 'fill-color': '#FF4A3D', 'fill-opacity': 0.25 } }, beforeId)
    map.addLayer({ id: 'fcs-zones-edge', type: 'line', source: SOURCE, paint: { 'line-color': '#FF4A3D', 'line-width': 1.5, 'line-opacity': 0.9 } }, beforeId)
  }

  apply(msg: ZoneMsg) {
    if (msg.type === 'zone_open') this.zones.set(msg.zone_id, msg)
    else this.zones.delete(msg.zone_id)
    this.render()
  }

  clear() {
    this.zones.clear()
    this.render()
  }

  private render() {
    ;(this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(zonesCollection(this.zones))
  }

  destroy() {
    for (const id of ['fcs-zones-edge', 'fcs-zones-fill']) if (this.map.getLayer(id)) this.map.removeLayer(id)
    if (this.map.getSource(SOURCE)) this.map.removeSource(SOURCE)
  }
}

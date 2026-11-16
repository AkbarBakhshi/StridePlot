// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { generateGPX } from '@/lib/gpx'
import type { LiveRoute } from '@/lib/types'

/** Two segments heading north: a short one, then one nine times as long, climbing 100 ft over the route. */
function route(summary: string): LiveRoute {
  const line = (coordinates: [number, number][]): GeoJSON.Feature => ({
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates },
  })
  return {
    id: 'r1',
    distance_miles: 1,
    estimated_minutes: 10,
    elevation_gain_ft: 100,
    elevation_loss_ft: 0,
    elevation_profile: {
      points: [
        { distance_miles: 0, elevation_ft: 800, lat: 39.97, lng: -86.128 },
        { distance_miles: 1, elevation_ft: 900, lat: 39.98, lng: -86.128 },
      ],
      total_gain_ft: 100,
      total_loss_ft: 0,
      max_elevation_ft: 900,
      min_elevation_ft: 800,
    },
    geojson: {
      type: 'FeatureCollection',
      features: [line([[-86.128, 39.97], [-86.128, 39.971]]), line([[-86.128, 39.971], [-86.128, 39.98]])],
    },
    surface_breakdown: {},
    summary,
    waypoints_used: [],
    bbox: [-86.128, 39.97, -86.128, 39.98],
  }
}

const elevations = (gpx: string) => [...gpx.matchAll(/<ele>([\d.]+)<\/ele>/g)].map((m) => Number(m[1]))

describe('GPX export', () => {
  it('writes each point once, with elevation taken by distance along the route', () => {
    const gpx = generateGPX(route('A loop'))
    const meters = elevations(gpx)
    expect(meters).toHaveLength(3)
    // The middle point is a tenth of the way along, not half: 810 ft, not 850 ft.
    expect(meters[1]).toBeCloseTo(810 * 0.3048, 0)
    expect(meters[2]).toBeCloseTo(900 * 0.3048, 0)
  })

  it('escapes text so the file stays valid XML', () => {
    const gpx = generateGPX(route('Trails & greenways <5 mi'))
    expect(gpx).toContain('<desc>Trails &amp; greenways &lt;5 mi</desc>')
    const doc = new DOMParser().parseFromString(gpx, 'application/xml')
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(doc.getElementsByTagName('trkpt')).toHaveLength(3)
  })
})

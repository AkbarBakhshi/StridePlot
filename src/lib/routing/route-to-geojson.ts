import type { RouteResult, RouteSegment } from './route-result'
import type { SurfaceType } from '@/lib/types'

/**
 * Classify a route segment's surface type based on available data.
 *
 * Valhalla's pedestrian maneuvers give us:
 * - rough_surface: true for unpaved/rough segments
 * - street_names: the road name
 *
 * Since Valhalla doesn't directly expose OSM highway tags in the route response,
 * we use heuristics. Step 5 will enrich this with actual OSM data lookups.
 */
function classifySegmentSurface(segment: RouteSegment): SurfaceType {
  if (segment.surface_type) return segment.surface_type

  const name = segment.name.toLowerCase()

  if (segment.rough_surface) {
    return 'trail'
  }

  if (
    name.includes('trail') ||
    name.includes('path') ||
    name.includes('greenway') ||
    name.includes('towpath') ||
    name.includes('monon')
  ) {
    return 'trail'
  }

  if (
    name.startsWith('us ') ||
    name.startsWith('sr ') ||
    name.startsWith('i-') ||
    name.includes('highway') ||
    name.includes('interstate') ||
    name.includes('expressway') ||
    name.includes('freeway')
  ) {
    return 'highway'
  }

  if (
    name.startsWith('state road') ||
    name.startsWith('county road') ||
    (name.includes('boulevard') ||
      (name.includes('avenue') && segment.distance > 0.3))
  ) {
    return 'primary_road'
  }

  if (
    name.includes('street') ||
    name.includes('drive') ||
    name.includes('lane') ||
    name.includes('court') ||
    name.includes('circle') ||
    name.includes('way') ||
    name.includes('place')
  ) {
    return 'residential'
  }

  if (name === 'unnamed' || name === '') {
    return 'sidewalk'
  }

  return 'residential'
}

/**
 * Convert a route result into a GeoJSON FeatureCollection.
 * Each segment becomes a separate Feature with surface_type properties,
 * allowing the frontend to color-code the route.
 *
 * Note: GeoJSON uses [lng, lat] coordinate order. Valhalla decoded coords
 * are [lat, lng], so we swap here.
 */
export function routeToGeoJSON(result: RouteResult): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = result.segments.map((segment) => {
    const surfaceType = classifySegmentSurface(segment)

    return {
      type: 'Feature',
      properties: {
        name: segment.name,
        surface_type: surfaceType,
        distance: segment.distance,
        time_seconds: segment.time_seconds,
        rough_surface: segment.rough_surface,
        instruction: segment.instruction,
      },
      geometry: {
        type: 'LineString',
        coordinates: segment.coordinates.map(([lat, lng]) => [lng, lat]),
      },
    }
  })

  return {
    type: 'FeatureCollection',
    features,
  }
}

/**
 * Calculate surface type breakdown percentages for the route card.
 */
export function calculateSurfaceBreakdown(
  result: RouteResult
): Record<SurfaceType, { miles: number; percent: number }> {
  const totals: Partial<Record<SurfaceType, number>> = {}

  for (const segment of result.segments) {
    const surfaceType = classifySegmentSurface(segment)
    totals[surfaceType] = (totals[surfaceType] ?? 0) + segment.distance
  }

  const totalDistance =
    result.distance || Object.values(totals).reduce((a, b) => a + (b ?? 0), 0)

  const breakdown = {} as Record<SurfaceType, { miles: number; percent: number }>

  const allTypes: SurfaceType[] = [
    'trail',
    'greenway',
    'sidewalk',
    'residential',
    'residential_quiet',
    'primary_road',
    'highway',
    'any',
  ]

  for (const type of allTypes) {
    const miles = totals[type] ?? 0
    breakdown[type] = {
      miles: Math.round(miles * 100) / 100,
      percent: totalDistance > 0 ? Math.round((miles / totalDistance) * 100) : 0,
    }
  }

  return breakdown
}

import { routeToGeoJSON, calculateSurfaceBreakdown } from '../routing/route-to-geojson'
import type { RouteResult } from '../routing/route-result'
import { describeAmenities } from '../route-amenities'
import { describeStops, summarizeStops } from '../route-stops'
import type { GenerateRouteResponse, ElevationProfile, RouteScore } from '../types'
import type { DistanceUnit } from '../units'

/**
 * Assemble the final route response from a Valhalla result and metadata.
 * Optional elevation, score, and surfaceBreakdown are included when provided.
 */
export function assembleRouteResponse(
  route: RouteResult,
  waypointsUsed: [number, number][],
  iterations: number,
  interpretation?: string,
  elevation?: ElevationProfile,
  score?: RouteScore,
  surfaceBreakdown?: Record<string, { miles: number; percent: number }>,
  unit: DistanceUnit = 'mi'
): GenerateRouteResponse {
  const geojson = routeToGeoJSON(route)
  const stops = route.pois ? summarizeStops(route.pois, route.distance) : undefined
  const finalBreakdown = surfaceBreakdown ?? calculateSurfaceBreakdown(route)

  const distanceStr = route.distance.toFixed(1)
  const timeMinutes = Math.round(route.time_seconds / 60)

  const dominantSurface = Object.entries(finalBreakdown)
    .filter(([, v]) => v.percent > 0)
    .sort(([, a], [, b]) => b.percent - a.percent)[0]
  const dominantSurfaceName = dominantSurface
    ? dominantSurface[0].replace('_', ' ')
    : 'mixed'
  const dominantPct = dominantSurface ? dominantSurface[1].percent : 0

  const segmentNames = route.segments
    .filter((s) => s.name && s.name !== 'Unnamed' && s.distance > 0.1)
    .map((s) => s.name)
  const uniqueNames = [...new Set(segmentNames)].slice(0, 4)
  const namesStr = uniqueNames.length > 0 ? ` along ${uniqueNames.join(', ')}` : ''

  const summary =
    interpretation ||
    `${distanceStr}-mile loop${namesStr}. ${dominantPct}% ${dominantSurfaceName}. ~${timeMinutes} min at an easy pace.`

  return {
    success: true,
    route: {
      id: `route_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      distance_miles: Math.round(route.distance * 100) / 100,
      estimated_minutes: timeMinutes,
      elevation_gain_ft: elevation?.total_gain_ft ?? 0,
      elevation_loss_ft: elevation?.total_loss_ft ?? 0,
      elevation_profile: elevation,
      score,
      geojson,
      surface_breakdown: finalBreakdown,
      summary,
      waypoints_used: waypointsUsed,
      bbox: route.bbox,
      pois: route.pois,
      stops,
      highlights: route.pois
        ? [...(stops ? [`Stops: ${describeStops(stops, unit)}`] : []), ...describeAmenities(route.pois, unit)]
        : undefined,
    },
    iterations,
  }
}

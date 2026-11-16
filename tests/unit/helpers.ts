import { haversineDistance, pointAtDistance } from '@/lib/orchestrator/geo-utils'
import type { RouteResult } from '@/lib/routing/route-result'
import type { RoutePoi } from '@/lib/types'

export type LatLng = [number, number]

export const CARMEL: LatLng = [39.97, -86.128]

/** [lat, lng] points walking `miles` from `from` on a compass bearing. */
export function walk(from: LatLng, bearingDeg: number, miles: number, steps = 20): LatLng[] {
  return Array.from({ length: steps + 1 }, (_, i) =>
    pointAtDistance(from[0], from[1], bearingDeg, (miles * i) / steps) as LatLng
  )
}

/** Join legs end to end: each leg is [bearing, miles]. */
export function path(from: LatLng, legs: Array<[number, number]>, stepsPerLeg = 20): LatLng[] {
  const points: LatLng[] = [from]
  for (const [bearingDeg, miles] of legs) {
    points.push(...walk(points[points.length - 1], bearingDeg, miles, stepsPerLeg).slice(1))
  }
  return points
}

export function lengthMiles(coords: LatLng[]): number {
  let miles = 0
  for (let i = 1; i < coords.length; i++) {
    miles += haversineDistance(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
  }
  return miles
}

/** A one-segment route over the points, as the engines return it. */
export function routeFrom(coords: LatLng[], pois?: RoutePoi[]): RouteResult {
  const distance = lengthMiles(coords)
  const lats = coords.map((c) => c[0])
  const lngs = coords.map((c) => c[1])
  return {
    coordinates: coords,
    distance,
    time_seconds: distance * 540,
    bbox: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
    segments: [
      { name: 'Test Path', coordinates: coords, distance, time_seconds: distance * 540, rough_surface: false, instruction: '' },
    ],
    pois,
  }
}

/** [lat, lng] points → [lng, lat] line, the GeoJSON order used for OSM lines. */
export function toLngLat(coords: LatLng[]): [number, number][] {
  return coords.map(([lat, lng]) => [lng, lat])
}

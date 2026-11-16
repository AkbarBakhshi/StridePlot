import type { ElevationPoint, RoutePoi } from '../types'
import type { GraphHopperRoute } from './graphhopper-client'

const METERS_PER_DEGREE = 111_320
/** A via point this close to the removed stretch was only there because of it. */
const WAYPOINT_METERS = 30
/** Mile markers this close to an end of the cut sit on the route, not on the removed stretch. */
const EDGE_MILES = 0.005

function meters(a: [number, number], b: [number, number]): number {
  return Math.hypot(
    (b[0] - a[0]) * METERS_PER_DEGREE,
    (b[1] - a[1]) * METERS_PER_DEGREE * Math.cos((a[0] * Math.PI) / 180)
  )
}

function lineMeters(line: [number, number][]): number {
  let total = 0
  for (let i = 1; i < line.length; i++) total += meters(line[i - 1], line[i])
  return total
}

/**
 * The route without the stretch between two of its points (indices into `routePoints`),
 * for a spur that leaves the route and comes straight back to the same spot. Distances,
 * mile markers and the elevation profile are shifted to match.
 */
export function cutRoute(route: GraphHopperRoute, fromIndex: number, toIndex: number): GraphHopperRoute {
  if (toIndex <= fromIndex) return route

  // Walk the segments with the same numbering routePoints uses.
  let index = -1
  let last: [number, number] | null = null
  let milesBefore = 0
  let cutStartMile: number | null = null
  let removedMiles = 0
  const removedPoints: [number, number][] = []
  const segments: GraphHopperRoute['segments'] = []

  for (const segment of route.segments) {
    const kept: [number, number][] = []
    for (const coord of segment.coordinates) {
      if (!last || last[0] !== coord[0] || last[1] !== coord[1]) index++
      last = coord
      if (index <= fromIndex || index >= toIndex) kept.push(coord)
      else removedPoints.push(coord)
    }
    const fullMeters = lineMeters(segment.coordinates)
    // Where the segment spans the cut, its two kept halves meet at the spur's base.
    const keptMeters = kept.length === segment.coordinates.length ? fullMeters : lineMeters(kept)
    const share = fullMeters > 0 ? Math.min(1, keptMeters / fullMeters) : 1
    const removedHere = segment.distance * (1 - share)
    if (removedHere > 0 && cutStartMile == null) cutStartMile = milesBefore + segment.distance * share
    removedMiles += removedHere
    milesBefore += segment.distance
    if (kept.length >= 2 && share > 0) {
      segments.push({
        ...segment,
        coordinates: kept,
        distance: segment.distance * share,
        time_seconds: segment.time_seconds * share,
      })
    }
  }
  if (removedMiles <= 0 || cutStartMile == null || segments.length === 0) return route
  const cutEndMile = cutStartMile + removedMiles

  const coordinates: [number, number][] = []
  for (const segment of segments) {
    for (const coord of segment.coordinates) {
      const previous = coordinates[coordinates.length - 1]
      if (previous && previous[0] === coord[0] && previous[1] === coord[1]) continue
      coordinates.push(coord)
    }
  }

  const shift = <T extends { mile: number } | { distance_miles: number }>(
    items: T[],
    mileOf: (item: T) => number,
    withMile: (item: T, mile: number) => T
  ): T[] =>
    items.flatMap((item) => {
      const mile = mileOf(item)
      if (mile <= cutStartMile! + EDGE_MILES) return [item]
      if (mile < cutEndMile - EDGE_MILES) return []
      return [withMile(item, mile - removedMiles)]
    })

  const pois = route.pois
    ? shift<RoutePoi>(
        route.pois,
        (poi) => poi.mile,
        (poi, mile) => ({ ...poi, mile: Math.round(mile * 100) / 100 })
      )
    : undefined

  // Climb and descent on the removed stretch come off the totals.
  let gain = 0
  let loss = 0
  const profile = route.elevation.points
  for (let i = 1; i < profile.length; i++) {
    if (profile[i].distance_miles <= cutStartMile + EDGE_MILES || profile[i - 1].distance_miles >= cutEndMile - EDGE_MILES) continue
    const change = profile[i].elevation_ft - profile[i - 1].elevation_ft
    if (change > 0) gain += change
    else loss -= change
  }
  // The samples either side of a spur's base land on the same mile; keep the first.
  const points = shift<ElevationPoint>(
    profile,
    (point) => point.distance_miles,
    (point, mile) => ({ ...point, distance_miles: Math.round(mile * 1000) / 1000 })
  ).filter((point, i, all) => i === 0 || point.distance_miles - all[i - 1].distance_miles > EDGE_MILES)
  const elevations = points.map((point) => point.elevation_ft)

  const lats = coordinates.map((c) => c[0])
  const lngs = coordinates.map((c) => c[1])
  const distance = route.distance - removedMiles
  return {
    ...route,
    coordinates,
    distance,
    time_seconds: route.distance > 0 ? route.time_seconds * (distance / route.distance) : route.time_seconds,
    bbox: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)],
    segments,
    pois,
    elevation: {
      points,
      total_gain_ft: Math.max(0, Math.round(route.elevation.total_gain_ft - gain)),
      total_loss_ft: Math.max(0, Math.round(route.elevation.total_loss_ft - loss)),
      max_elevation_ft: elevations.length > 0 ? Math.max(...elevations) : route.elevation.max_elevation_ft,
      min_elevation_ft: elevations.length > 0 ? Math.min(...elevations) : route.elevation.min_elevation_ft,
    },
    waypoints: route.waypoints.filter(
      (waypoint) => !removedPoints.some((removed) => meters(waypoint, removed) <= WAYPOINT_METERS)
    ),
  }
}

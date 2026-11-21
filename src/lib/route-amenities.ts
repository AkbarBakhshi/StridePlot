import type { Amenity } from './geocoding/amenities'
import { formatNumber, type DistanceUnit } from './units'
import { bearing, haversineDistance, pointAtDistance } from './orchestrator/geo-utils'
import type { NearbyStop, RoutePoi } from './types'

const METERS_PER_DEGREE = 111_320
/** Close enough to see it and step off the path for it. */
const PASS_DISTANCE_METERS = 60
/** Hits further apart than this along the route are separate visits (out-and-backs pass twice). */
const SEPARATE_PASS_MILES = 0.25
/** Fountains closer than this along the route are one water stop to a runner. */
const SAME_STOP_MILES = 0.25
/** When the runner asks for several stops, ones closer than this along the route count once. */
const SEPARATE_STOP_MILES = 1

/**
 * Every pass of the route by an amenity, as POIs with mile markers.
 * `coordinates` are [lat, lng]; miles are scaled to the routed distance.
 */
export function locateAmenities(
  coordinates: [number, number][],
  totalMiles: number,
  amenities: Amenity[]
): RoutePoi[] {
  if (coordinates.length < 2 || amenities.length === 0) return []

  const cumulative = [0]
  for (let i = 1; i < coordinates.length; i++) {
    const [lat1, lng1] = coordinates[i - 1]
    const [lat2, lng2] = coordinates[i]
    cumulative.push(cumulative[i - 1] + haversineDistance(lat1, lng1, lat2, lng2))
  }
  const scale = cumulative[cumulative.length - 1] > 0 ? totalMiles / cumulative[cumulative.length - 1] : 0

  const padDegrees = (PASS_DISTANCE_METERS * 2) / METERS_PER_DEGREE
  const lats = coordinates.map((c) => c[0])
  const lngs = coordinates.map((c) => c[1])
  const bounds = {
    minLat: Math.min(...lats) - padDegrees,
    maxLat: Math.max(...lats) + padDegrees,
    minLng: Math.min(...lngs) - padDegrees * 1.5,
    maxLng: Math.max(...lngs) + padDegrees * 1.5,
  }

  const pois: RoutePoi[] = []
  for (const amenity of amenities) {
    if (amenity.lat < bounds.minLat || amenity.lat > bounds.maxLat) continue
    if (amenity.lng < bounds.minLng || amenity.lng > bounds.maxLng) continue

    const lngScale = METERS_PER_DEGREE * Math.cos((amenity.lat * Math.PI) / 180)
    const hits: Array<{ mile: number; meters: number }> = []
    for (let i = 1; i < coordinates.length; i++) {
      const ax = (coordinates[i - 1][1] - amenity.lng) * lngScale
      const ay = (coordinates[i - 1][0] - amenity.lat) * METERS_PER_DEGREE
      const bx = (coordinates[i][1] - amenity.lng) * lngScale
      const by = (coordinates[i][0] - amenity.lat) * METERS_PER_DEGREE
      const dx = bx - ax
      const dy = by - ay
      const lengthSq = dx * dx + dy * dy
      const t = lengthSq > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq)) : 0
      const meters = Math.hypot(ax + t * dx, ay + t * dy)
      if (meters > PASS_DISTANCE_METERS) continue
      const mile = (cumulative[i - 1] + t * (cumulative[i] - cumulative[i - 1])) * scale
      hits.push({ mile, meters })
    }

    let pass: { mile: number; meters: number } | null = null
    let lastMile = -Infinity
    const flush = () => {
      if (pass) pois.push(toPoi(amenity, pass.mile))
      pass = null
    }
    for (const hit of hits) {
      if (hit.mile - lastMile > SEPARATE_PASS_MILES) flush()
      if (!pass || hit.meters < pass.meters) pass = hit
      lastMile = hit.mile
    }
    flush()
  }

  return dedupeNearby(pois.sort((a, b) => a.mile - b.mile))
}

function toPoi(amenity: Amenity, mile: number): RoutePoi {
  return {
    type: amenity.type,
    lat: amenity.lat,
    lng: amenity.lng,
    mile: Math.round(mile * 100) / 100,
    ...(amenity.name ? { name: amenity.name } : {}),
  }
}

/** Parks often map several fountains a few metres apart; one is enough per visit. */
function dedupeNearby(pois: RoutePoi[]): RoutePoi[] {
  return pois.filter(
    (poi, i) =>
      !pois.slice(0, i).some((prev) => prev.type === poi.type && Math.abs(prev.mile - poi.mile) < SAME_STOP_MILES)
  )
}

/** A stop is a few miles into the run: at most this share of it, and never more than the cap. */
const START_ZONE_SHARE = 0.2
const START_ZONE_MAX_MILES = 3
/** ...and not in the last stretch, where the runner is nearly done. */
const FINISH_ZONE_SHARE = 0.1
const FINISH_ZONE_MAX_MILES = 1.5
/** Even a stop wanted early ("a restroom in the first 2 miles") isn't the one at the start. */
const AT_START_MILES = 0.25

/**
 * Where along a run a water fountain or restroom doesn't count as a stop: near the start the
 * runner has just set off (and a pin dropped by a park's toilets would otherwise give a loop
 * two "stops", at mile 0 and at the finish), and near the finish they are nearly done.
 * 13.1 mi: the first 2.6 mi and the last 1.3 mi. 5 mi: the first 1 mi and the last 0.5 mi.
 */
export function stopZones(totalMiles: number, options: { early?: boolean } = {}): { start: number; finish: number } {
  return {
    start: options.early ? Math.min(AT_START_MILES, totalMiles * START_ZONE_SHARE) : Math.min(START_ZONE_MAX_MILES, totalMiles * START_ZONE_SHARE),
    finish: Math.min(FINISH_ZONE_MAX_MILES, totalMiles * FINISH_ZONE_SHARE),
  }
}

/** The stops a runner would make on the way: not at the start or finish (`stopZones`). */
export function usableStops<T extends { mile: number }>(pois: T[], totalMiles: number, options: { early?: boolean } = {}): T[] {
  const zones = stopZones(totalMiles, options)
  return pois.filter((poi) => poi.mile >= zones.start && poi.mile <= totalMiles - zones.finish)
}

/**
 * Stops of one type a runner can actually make: passes at least SEPARATE_STOP_MILES apart.
 * The same restroom passed at mile 2 and mile 10 is two stops; two passes on a short
 * spur to it are one.
 */
export function countStops(
  pois: RoutePoi[],
  type: 'water' | 'restroom',
  /** The route's length: with it, stops at the start or finish don't count (see `stopZones`). */
  totalMiles?: number,
  options: { early?: boolean } = {}
): number {
  let count = 0
  let last = -Infinity
  const kept = totalMiles == null ? pois : usableStops(pois, totalMiles, options)
  for (const poi of kept.filter((p) => p.type === type).sort((a, b) => a.mile - b.mile)) {
    if (poi.mile - last < SEPARATE_STOP_MILES) continue
    count++
    last = poi.mile
  }
  return count
}

/** Stops shown as "nearby" lie within this of the route. */
export const NEARBY_STOP_METERS = 800
/** Mapped points this close together are one stop (a park's three toilets). */
const SAME_SITE_METERS = 100
const MAX_NEARBY_STOPS = 30

/** Where a point is closest to a route: straight-line metres off it, and the mile there. */
export function closestOnRoute(
  coordinates: [number, number][],
  totalMiles: number,
  point: { lat: number; lng: number }
): { off_route_m: number; mile: number; index: number } {
  const lngScale = METERS_PER_DEGREE * Math.cos((point.lat * Math.PI) / 180)
  let travelled = 0
  let best = { off_route_m: Infinity, along: 0, index: 0 }
  for (let i = 1; i < coordinates.length; i++) {
    const ax = (coordinates[i - 1][1] - point.lng) * lngScale
    const ay = (coordinates[i - 1][0] - point.lat) * METERS_PER_DEGREE
    const bx = (coordinates[i][1] - point.lng) * lngScale
    const by = (coordinates[i][0] - point.lat) * METERS_PER_DEGREE
    const dx = bx - ax
    const dy = by - ay
    const lengthSq = dx * dx + dy * dy
    const t = lengthSq > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq)) : 0
    const meters = Math.hypot(ax + t * dx, ay + t * dy)
    const length = Math.sqrt(lengthSq)
    if (meters < best.off_route_m) best = { off_route_m: meters, along: travelled + t * length, index: t < 0.5 ? i - 1 : i }
    travelled += length
  }
  const scale = travelled > 0 ? totalMiles / travelled : 0
  return { off_route_m: best.off_route_m, mile: best.along * scale, index: best.index }
}

/**
 * Water and restrooms within NEARBY_STOP_METERS of the route that it doesn't pass,
 * nearest first, one per site.
 */
export function nearbyStops(
  coordinates: [number, number][],
  totalMiles: number,
  amenities: Amenity[],
  maxMeters = NEARBY_STOP_METERS
): NearbyStop[] {
  if (coordinates.length < 2 || amenities.length === 0) return []
  const pad = maxMeters / METERS_PER_DEGREE
  const lats = coordinates.map((c) => c[0])
  const lngs = coordinates.map((c) => c[1])
  const [minLat, maxLat] = [Math.min(...lats) - pad, Math.max(...lats) + pad]
  const lngPad = pad / Math.cos((lats[0] * Math.PI) / 180)
  const [minLng, maxLng] = [Math.min(...lngs) - lngPad, Math.max(...lngs) + lngPad]
  const found: NearbyStop[] = []
  for (const amenity of amenities) {
    if (amenity.lat < minLat || amenity.lat > maxLat || amenity.lng < minLng || amenity.lng > maxLng) continue
    const { off_route_m, mile } = closestOnRoute(coordinates, totalMiles, amenity)
    if (off_route_m <= PASS_DISTANCE_METERS || off_route_m > maxMeters) continue
    found.push({ ...amenity, off_route_m: Math.round(off_route_m), mile: Math.round(mile * 100) / 100 })
  }
  const sameSite = (a: NearbyStop, b: NearbyStop) =>
    a.type === b.type &&
    Math.hypot((a.lat - b.lat) * METERS_PER_DEGREE, (a.lng - b.lng) * METERS_PER_DEGREE * Math.cos((a.lat * Math.PI) / 180)) <
      SAME_SITE_METERS
  const sites: NearbyStop[] = []
  for (const stop of found.sort((a, b) => a.off_route_m - b.off_route_m)) {
    if (!sites.some((site) => sameSite(site, stop))) sites.push(stop)
  }
  return sites.slice(0, MAX_NEARBY_STOPS)
}

/** Longest distance the runner goes without passing water, counting the start and finish. */
export function longestDryStretch(pois: RoutePoi[], totalMiles: number): number {
  const miles = pois.filter((p) => p.type === 'water').map((p) => p.mile)
  const boundaries = [0, ...miles.sort((a, b) => a - b), totalMiles]
  let longest = 0
  for (let i = 1; i < boundaries.length; i++) longest = Math.max(longest, boundaries[i] - boundaries[i - 1])
  return Math.round(longest * 100) / 100
}

export function describeAmenities(pois: RoutePoi[], unit: DistanceUnit = 'mi'): string[] {
  const lines: string[] = []
  const water = pois.filter((p) => p.type === 'water')
  const restrooms = pois.filter((p) => p.type === 'restroom')
  const at = (stops: RoutePoi[]) => `${unit} ${stops.map((p) => formatNumber(p.mile, unit)).join(', ')}`
  if (water.length > 0) lines.push(`Water at ${at(water)}`)
  if (restrooms.length > 0) lines.push(`Restroom${restrooms.length === 1 ? '' : 's'} at ${at(restrooms)}`)
  return lines
}

/**
 * Waypoints for a loop that visits amenities: target points are spread around a circle
 * through the start sized for `loopMiles`, and each snaps to the nearest unused amenity
 * close to it. Guarantees at least one of each required type when any is in reach.
 */
export function planAmenityLoop(options: {
  start: { lat: number; lng: number }
  amenities: Amenity[]
  /** Straight-line perimeter to aim for. */
  loopMiles: number
  rotationDeg: number
  /** Intermediate water stops wanted (from "water every N miles"). */
  waterStops: number
  needWater: boolean
  needRestroom: boolean
  /** Distinct restrooms to visit when the runner asked for more than one. Default 1. */
  restroomCount?: number
  /** Distinct fountains to visit when the runner asked for more than one. Default 1. */
  waterCount?: number
}): [number, number][] {
  const { start, amenities, loopMiles, rotationDeg, waterStops, needWater, needRestroom } = options
  const wanted = {
    water: needWater ? Math.max(1, options.waterCount ?? 1) : 0,
    restroom: needRestroom ? Math.max(1, options.restroomCount ?? 1) : 0,
  }
  const radius = loopMiles / (2 * Math.PI)
  const [centerLat, centerLng] = pointAtDistance(start.lat, start.lng, rotationDeg, radius)
  const count = Math.max(3, waterStops, wanted.water + wanted.restroom)
  const targets = Array.from({ length: count }, (_, i) =>
    pointAtDistance(centerLat, centerLng, rotationDeg + 180 + (360 * (i + 1)) / (count + 1), radius)
  )

  const pool = amenities.filter((a) => (a.type === 'water' ? needWater : needRestroom))
  const snapMiles = Math.max(0.6 * radius, 0.25)
  const snapped: (Amenity | null)[] = []
  for (const [lat, lng] of targets) {
    const nearest = closest(pool.filter((a) => !snapped.includes(a)), lat, lng)
    snapped.push(nearest && nearest.miles <= snapMiles ? nearest.amenity : null)
  }

  // Make sure each required type is visited as often as asked, taking free points first and
  // never giving up a stop of a type that is still short.
  for (const type of ['water', 'restroom'] as const) {
    while (snapped.filter((a) => a?.type === type).length < wanted[type]) {
      const candidates = pool.filter((a) => a.type === type && !snapped.includes(a))
      const taken = (i: number) => snapped[i] != null
      const spare = (i: number) => {
        const other = snapped[i]
        if (!other) return true
        return other.type !== type && snapped.filter((a) => a?.type === other.type).length > wanted[other.type]
      }
      const free = targets.map((_, i) => i).filter((i) => !taken(i))
      const replaceable = targets.map((_, i) => i).filter((i) => taken(i) && spare(i))
      let best: { index: number; amenity: Amenity; miles: number } | null = null
      for (const index of free.length > 0 ? free : replaceable) {
        const found = closest(candidates, targets[index][0], targets[index][1])
        if (found && found.miles <= radius * 1.5 && (!best || found.miles < best.miles)) best = { index, ...found }
      }
      if (!best) break
      snapped[best.index] = best.amenity
    }
  }

  const startPoint: [number, number] = [start.lat, start.lng]
  // Snapping can pull a point past its neighbour; visit them in order around the circle.
  const startAngle = bearing(centerLat, centerLng, start.lat, start.lng)
  const points = targets
    .map((target, i): [number, number] => {
      const amenity = snapped[i]
      return amenity ? [amenity.lat, amenity.lng] : target
    })
    .map((point) => ({ point, angle: (bearing(centerLat, centerLng, point[0], point[1]) - startAngle + 360) % 360 }))
    .sort((a, b) => a.angle - b.angle)
    .map(({ point }) => point)
  return [startPoint, ...points, startPoint]
}

function closest(amenities: Amenity[], lat: number, lng: number): { amenity: Amenity; miles: number } | null {
  let best: { amenity: Amenity; miles: number } | null = null
  for (const amenity of amenities) {
    const miles = haversineDistance(lat, lng, amenity.lat, amenity.lng)
    if (!best || miles < best.miles) best = { amenity, miles }
  }
  return best
}

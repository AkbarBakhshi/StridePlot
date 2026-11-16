import type { Amenity } from './geocoding/amenities'
import { formatNumber, type DistanceUnit } from './units'
import { bearing, haversineDistance, pointAtDistance } from './orchestrator/geo-utils'
import type { RoutePoi } from './types'

const METERS_PER_DEGREE = 111_320
/** Close enough to see it and step off the path for it. */
const PASS_DISTANCE_METERS = 60
/** Hits further apart than this along the route are separate visits (out-and-backs pass twice). */
const SEPARATE_PASS_MILES = 0.25
/** Fountains closer than this along the route are one water stop to a runner. */
const SAME_STOP_MILES = 0.25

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
}): [number, number][] {
  const { start, amenities, loopMiles, rotationDeg, waterStops, needWater, needRestroom } = options
  const radius = loopMiles / (2 * Math.PI)
  const [centerLat, centerLng] = pointAtDistance(start.lat, start.lng, rotationDeg, radius)
  const count = Math.max(3, waterStops)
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

  for (const type of ['water', 'restroom'] as const) {
    const needed = type === 'water' ? needWater : needRestroom
    if (!needed || snapped.some((a) => a?.type === type)) continue
    const candidates = pool.filter((a) => a.type === type)
    const free = targets.map((_, i) => i).filter((i) => snapped[i] === null)
    let best: { index: number; amenity: Amenity; miles: number } | null = null
    for (const index of free.length > 0 ? free : targets.map((_, i) => i)) {
      const found = closest(candidates, targets[index][0], targets[index][1])
      if (found && found.miles <= radius * 1.5 && (!best || found.miles < best.miles)) best = { index, ...found }
    }
    if (best) snapped[best.index] = best.amenity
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

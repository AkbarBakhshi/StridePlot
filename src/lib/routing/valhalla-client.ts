import type {
  ValhallaRouteRequest,
  ValhallaRouteResponse,
  ValhallaLocation,
  ValhallaPedestrianCostingOptions,
} from './types'
import { decodePolyline } from './decode-polyline'
import { buildCostingOptions } from './costing-profiles'

const VALHALLA_URL = process.env.VALHALLA_URL || 'http://localhost:8002'

export interface RouteRequest {
  /** Ordered list of [lat, lng] waypoints to route through */
  waypoints: [number, number][]
  /** Surface preferences from the parser */
  surface_preferences?: {
    prefer?: string[]
    preferred?: string[]
    acceptable?: string[]
    avoid?: string[]
  }
  /** Elevation preference */
  elevation_preference?: string
  /** Whether the runner needs lit streets */
  lighting_required?: boolean
  /** Time of day */
  time_of_day?: string | null
  /** Locations to exclude from routing as [lat, lng] pairs */
  exclude_locations?: [number, number][]
  /** Units for the response */
  units?: 'miles' | 'kilometers'
  /** Number of alternate routes to request (0-2) */
  alternates?: number
  /**
   * Per-waypoint preferred travel headings (degrees, 0=north clockwise).
   * Waypoints with a heading use 'break' type so Valhalla respects the
   * direction constraint, preventing center-cutting on loops.
   * Set to undefined for waypoints that should remain unconstrained.
   */
  waypoint_headings?: (number | undefined)[]
}

export interface RouteSegment {
  /** Street or trail name */
  name: string
  /** Coordinates for this segment (subset of the full route) as [lat, lng] */
  coordinates: [number, number][]
  /** Distance of this segment */
  distance: number
  /** Time for this segment in seconds */
  time_seconds: number
  /** Whether the surface is rough (from Valhalla's rough_surface flag) */
  rough_surface: boolean
  /** The maneuver instruction */
  instruction: string
}

export interface RouteResult {
  /** Decoded coordinates as [lat, lng] pairs */
  coordinates: [number, number][]
  /** Total distance in the requested units */
  distance: number
  /** Estimated time in seconds */
  time_seconds: number
  /** Bounding box [min_lng, min_lat, max_lng, max_lat] */
  bbox: [number, number, number, number]
  /** Per-maneuver segments with street names */
  segments: RouteSegment[]
  /** The raw Valhalla response (for debugging) */
  raw_response: ValhallaRouteResponse
}

function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const toDeg = (r: number) => (r * 180) / Math.PI
  const dLng = toRad(lng2 - lng1)
  const y = Math.sin(dLng) * Math.cos(toRad(lat2))
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

/**
 * Route a loop by making a separate Valhalla call for each leg **sequentially**,
 * adding previously-used road positions to `exclude_locations` so that each
 * subsequent leg is forced onto different roads. This is what actually prevents
 * two legs from sharing the same road in opposite directions.
 *
 * Each leg also gets a heading constraint on its departure to push it in the
 * right direction around the perimeter.
 */
export async function requestLoopRoute(request: RouteRequest): Promise<RouteResult> {
  const {
    waypoints,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    waypoint_headings: _,
    exclude_locations: baseExclusions,
    ...routeOpts
  } = request

  // ~150 m grid for deduplicating exclude points so we don't flood Valhalla
  const GRID = 0.0014
  // Points within this radius (in degrees, ~500 m) of ANY waypoint are kept
  // accessible so subsequent legs can still reach shared waypoints.
  const WP_BUFFER = 0.005

  const legs: RouteResult[] = []
  const excludePoints: [number, number][] = [...(baseExclusions || [])]
  const usedCells = new Set<string>()

  for (let i = 0; i < waypoints.length - 1; i++) {
    const from = waypoints[i]
    const to = waypoints[i + 1]
    const heading = bearingDeg(from[0], from[1], to[0], to[1])

    let leg: RouteResult
    try {
      leg = await requestRoute({
        ...routeOpts,
        waypoints: [from, to],
        waypoint_headings: [heading, undefined],
        exclude_locations: excludePoints.length > 0 ? excludePoints : undefined,
      })
    } catch {
      // Exclusions may have blocked every viable path — retry without them
      leg = await requestRoute({
        ...routeOpts,
        waypoints: [from, to],
        waypoint_headings: [heading, undefined],
      })
    }

    legs.push(leg)

    // Sample one point per ~150 m grid cell from this leg's path and add it to
    // the exclude list for all future legs. Skip cells near any waypoint.
    for (const [lat, lng] of leg.coordinates) {
      const cellKey = `${Math.round(lat / GRID)},${Math.round(lng / GRID)}`
      if (usedCells.has(cellKey)) continue
      usedCells.add(cellKey)

      const nearWaypoint = waypoints.some(
        (wp) =>
          Math.abs(lat - wp[0]) < WP_BUFFER &&
          Math.abs(lng - wp[1]) < WP_BUFFER
      )
      if (!nearWaypoint) {
        excludePoints.push([lat, lng])
      }
    }
  }

  // Combine all legs into a single RouteResult
  const allCoordinates: [number, number][] = []
  const allSegments: RouteSegment[] = []
  let totalDistance = 0
  let totalTime = 0
  const bb = { minLon: Infinity, minLat: Infinity, maxLon: -Infinity, maxLat: -Infinity }

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]
    allCoordinates.push(...(i > 0 ? leg.coordinates.slice(1) : leg.coordinates))
    allSegments.push(...leg.segments)
    totalDistance += leg.distance
    totalTime += leg.time_seconds
    bb.minLon = Math.min(bb.minLon, leg.bbox[0])
    bb.minLat = Math.min(bb.minLat, leg.bbox[1])
    bb.maxLon = Math.max(bb.maxLon, leg.bbox[2])
    bb.maxLat = Math.max(bb.maxLat, leg.bbox[3])
  }

  return {
    coordinates: allCoordinates,
    distance: totalDistance,
    time_seconds: totalTime,
    bbox: [bb.minLon, bb.minLat, bb.maxLon, bb.maxLat],
    segments: allSegments,
    raw_response: legs[0].raw_response,
  }
}

/**
 * Request a pedestrian route from Valhalla between the given waypoints.
 */
export async function requestRoute(request: RouteRequest): Promise<RouteResult> {
  const units = request.units || 'miles'

  const locations: ValhallaLocation[] = request.waypoints.map((wp, i) => {
    const isFirst = i === 0
    const isLast = i === request.waypoints.length - 1
    const heading = request.waypoint_headings?.[i]

    // Start/end are 'break' (required by Valhalla). ALL intermediates are 'through'
    // so Valhalla globally optimizes a single continuous path. Heading constraints
    // on 'through' locations filter candidate edges to those matching the desired
    // travel direction, preventing center-cutting on loops without creating
    // independent legs (which cause spoke/petal patterns).
    const loc: ValhallaLocation = {
      lat: wp[0],
      lon: wp[1],
      type: isFirst || isLast ? 'break' : 'through',
    }

    if (heading != null && !isLast) {
      loc.heading = Math.round(heading) % 360
      loc.heading_tolerance = 60
    }

    return loc
  })

  const costingOptions: ValhallaPedestrianCostingOptions = buildCostingOptions({
    surface_preferences: request.surface_preferences,
    elevation_preference: request.elevation_preference,
    lighting_required: request.lighting_required,
    time_of_day: request.time_of_day,
  })

  const valhallaRequest: ValhallaRouteRequest = {
    locations,
    costing: 'pedestrian',
    costing_options: {
      pedestrian: costingOptions,
    },
    units,
    directions_options: { units },
    alternates: request.alternates || 0,
  }

  if (request.exclude_locations && request.exclude_locations.length > 0) {
    valhallaRequest.exclude_locations = request.exclude_locations.map(([lat, lng]) => ({
      lat,
      lon: lng,
    }))
  }

  const response = await fetch(`${VALHALLA_URL}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(valhallaRequest),
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`Valhalla routing failed (${response.status}): ${errorText}`)
  }

  const data: ValhallaRouteResponse = await response.json()

  if (!data.trip || !data.trip.legs || data.trip.legs.length === 0) {
    throw new Error('Valhalla returned no route')
  }

  const allCoordinates: [number, number][] = []
  const allSegments: RouteSegment[] = []

  for (let legIdx = 0; legIdx < data.trip.legs.length; legIdx++) {
    const leg = data.trip.legs[legIdx]
    const decoded = decodePolyline(leg.shape)

    // Skip first point of subsequent legs — it duplicates the last point of the
    // previous leg at break boundaries.
    allCoordinates.push(...(legIdx > 0 ? decoded.slice(1) : decoded))

    for (const maneuver of leg.maneuvers) {
      const segCoords = decoded.slice(maneuver.begin_shape_index, maneuver.end_shape_index + 1)

      if (segCoords.length > 0) {
        allSegments.push({
          name: maneuver.street_names?.[0] || 'Unnamed',
          coordinates: segCoords,
          distance: maneuver.length,
          time_seconds: maneuver.time,
          rough_surface: maneuver.rough || maneuver.rough_surface || false,
          instruction: maneuver.instruction,
        })
      }
    }
  }

  const summary = data.trip.summary || data.trip.legs[0].summary

  return {
    coordinates: allCoordinates,
    distance: summary.length,
    time_seconds: summary.time,
    bbox: [summary.min_lon, summary.min_lat, summary.max_lon, summary.max_lat],
    segments: allSegments,
    raw_response: data,
  }
}

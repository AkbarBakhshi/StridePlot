import { measureBacktrackRatio } from '../scoring/loop-quality'
import {
  requestLoopRoute,
  requestRoute,
  type RouteRequest,
  type RouteResult,
} from './valhalla-client'

interface SpurCandidate {
  start_index: number
  end_index: number
  length_miles: number
  closure_miles: number
  excursion_miles: number
  impact_score: number
}

interface SpurCleanupOptions {
  is_loop?: boolean
  protected_points?: [number, number][]
  max_passes?: number
}

const MAX_CLEANUP_PASSES = 4
const MAX_SPUR_LENGTH_MILES = 0.35
const MIN_SPUR_LENGTH_MILES = 0.015
const CLOSE_LOOP_MILES = 0.05
const MIN_EXCURSION_MILES = 0.01
const PROTECTED_BUFFER_MILES = 0.02
const MIN_PATH_INEFFICIENCY = 2.5

export async function cleanUpRouteSpurs(
  route: RouteResult,
  request: RouteRequest,
  options: SpurCleanupOptions = {}
): Promise<RouteResult> {
  let currentRoute = route
  let excludeLocations = [...(request.exclude_locations ?? [])]

  for (let pass = 0; pass < (options.max_passes ?? MAX_CLEANUP_PASSES); pass++) {
    const spur = detectShortSpur(
      currentRoute.coordinates,
      options.protected_points ?? request.waypoints
    )

    if (!spur) break

    const sampledExclusions = sampleSpurInterior(
      currentRoute.coordinates.slice(spur.start_index, spur.end_index + 1),
      options.protected_points ?? request.waypoints
    )

    if (sampledExclusions.length === 0) break

    const rerouteRequest: RouteRequest = {
      ...request,
      exclude_locations: [...excludeLocations, ...sampledExclusions],
    }

    try {
      const rerouted = options.is_loop
        ? await requestLoopRoute(rerouteRequest)
        : await requestRoute(rerouteRequest)

      const oldBacktrack = measureBacktrackRatio(currentRoute)
      const newBacktrack = measureBacktrackRatio(rerouted)

      if (newBacktrack >= oldBacktrack - 0.002) {
        break
      }

      console.log(
        '[spur-cleanup]',
        JSON.stringify({
          pass: pass + 1,
          old_backtrack: oldBacktrack,
          new_backtrack: newBacktrack,
          spur_length_miles: spur.length_miles,
          spur_closure_miles: spur.closure_miles,
          spur_excursion_miles: spur.excursion_miles,
          sampled_exclusions: sampledExclusions.length,
        })
      )

      currentRoute = rerouted
      excludeLocations = rerouteRequest.exclude_locations ?? excludeLocations
    } catch (error) {
      console.log('[spur-cleanup] reroute failed', error)
      break
    }
  }

  return currentRoute
}

function detectShortSpur(
  coordinates: [number, number][],
  protectedPoints: [number, number][]
): SpurCandidate | null {
  if (coordinates.length < 8) return null

  const cumulativeMiles = buildCumulativeMiles(coordinates)
  let best: SpurCandidate | null = null

  for (let start = 1; start < coordinates.length - 4; start++) {
    const startCoord = coordinates[start]
    if (isNearProtectedPoint(startCoord, protectedPoints)) continue

    for (let end = start + 3; end < coordinates.length - 1; end++) {
      const subpathLength = cumulativeMiles[end] - cumulativeMiles[start]

      if (subpathLength > MAX_SPUR_LENGTH_MILES) break
      if (subpathLength < MIN_SPUR_LENGTH_MILES) continue

      const endCoord = coordinates[end]
      const closureMiles = haversineMiles(
        startCoord[0],
        startCoord[1],
        endCoord[0],
        endCoord[1]
      )

      if (closureMiles > CLOSE_LOOP_MILES) continue
      if (isNearProtectedPoint(endCoord, protectedPoints)) continue

      let excursionMiles = 0
      for (let i = start + 1; i < end; i++) {
        excursionMiles = Math.max(
          excursionMiles,
          haversineMiles(
            startCoord[0],
            startCoord[1],
            coordinates[i][0],
            coordinates[i][1]
          )
        )
      }

      if (excursionMiles < MIN_EXCURSION_MILES) continue
      const inefficiency = subpathLength / Math.max(closureMiles, 0.005)
      if (inefficiency < MIN_PATH_INEFFICIENCY && closureMiles > 0.008) continue

      const impactScore =
        subpathLength * 3 +
        excursionMiles * 2 -
        closureMiles * 6 +
        Math.min(inefficiency, 8) * 0.02

      const candidate: SpurCandidate = {
        start_index: start,
        end_index: end,
        length_miles: subpathLength,
        closure_miles: closureMiles,
        excursion_miles: excursionMiles,
        impact_score: impactScore,
      }

      if (
        !best ||
        candidate.impact_score > best.impact_score ||
        (candidate.impact_score === best.impact_score &&
          candidate.closure_miles < best.closure_miles)
      ) {
        best = candidate
      }
    }
  }

  return best
}

function sampleSpurInterior(
  spurCoords: [number, number][],
  protectedPoints: [number, number][]
): [number, number][] {
  if (spurCoords.length < 5) return []

  const interior = spurCoords.slice(1, -1)
  const samples: [number, number][] = []
  const step = Math.max(1, Math.floor(interior.length / 5))

  for (let i = 0; i < interior.length; i += step) {
    const point = interior[i]
    if (!isNearProtectedPoint(point, protectedPoints, PROTECTED_BUFFER_MILES * 0.75)) {
      samples.push(point)
    }
    if (samples.length >= 5) break
  }

  const midpoint = interior[Math.floor(interior.length / 2)]
  if (midpoint && !isNearProtectedPoint(midpoint, protectedPoints, PROTECTED_BUFFER_MILES * 0.75)) {
    samples.push(midpoint)
  }

  return dedupePoints(samples)
}

function buildCumulativeMiles(coords: [number, number][]): number[] {
  const cumulative = new Array<number>(coords.length).fill(0)
  for (let i = 1; i < coords.length; i++) {
    cumulative[i] =
      cumulative[i - 1] +
      haversineMiles(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
  }
  return cumulative
}

function isNearProtectedPoint(
  point: [number, number],
  protectedPoints: [number, number][],
  thresholdMiles = PROTECTED_BUFFER_MILES
): boolean {
  return protectedPoints.some(
    ([lat, lng]) => haversineMiles(point[0], point[1], lat, lng) <= thresholdMiles
  )
}

function dedupePoints(points: [number, number][]): [number, number][] {
  const seen = new Set<string>()
  const unique: [number, number][] = []

  for (const [lat, lng] of points) {
    const key = `${lat.toFixed(5)},${lng.toFixed(5)}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push([lat, lng])
  }

  return unique
}

function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return 3958.8 * c
}

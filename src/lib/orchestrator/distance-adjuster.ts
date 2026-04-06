import { scaleWaypoints } from './waypoint-generator'
import {
  requestRoute,
  requestLoopRoute,
  type RouteRequest,
  type RouteResult,
} from '../routing/valhalla-client'
import { cleanUpRouteSpurs } from '../routing/spur-cleanup'

interface AdjustmentConfig {
  waypoints: [number, number][]
  center_lat: number
  center_lng: number
  target_distance_miles: number
  tolerance_pct: number
  max_iterations: number
  surface_preferences?: Record<string, unknown>
  elevation_preference?: string
  lighting_required?: boolean
  time_of_day?: string | null
  exclude_locations?: [number, number][]
  /** When true, treat the route as a loop and scale around the loop centroid. */
  use_loop_headings?: boolean
  random?: () => number
}

export interface AdjustmentResult {
  route: RouteResult
  waypoints: [number, number][]
  iterations: number
  final_distance: number
  within_tolerance: boolean
}

type RouteRequestSurface = {
  prefer?: string[]
  preferred?: string[]
  acceptable?: string[]
  avoid?: string[]
}

/**
 * Iteratively scale loop waypoints until the routed distance is within tolerance.
 *
 * Strategy: proportional scaling with dampening.
 * - Route through current waypoints via Valhalla.
 * - Compute scale factor = target / actual, dampened toward 1 to avoid overshooting.
 * - Repeat until within tolerance or max iterations reached.
 * - Track the best result in case we never converge.
 *
 * Converges quickly because routed distance scales roughly linearly with waypoint radius.
 */
export async function adjustLoopDistance(
  config: AdjustmentConfig
): Promise<AdjustmentResult> {
  let currentWaypoints = config.waypoints
  let bestRoute: RouteResult | null = null
  let bestWaypoints = currentWaypoints
  let bestDistanceError = Infinity
  let iterations = 0

  const minDistance = config.target_distance_miles * (1 - config.tolerance_pct / 100)
  const maxDistance = config.target_distance_miles * (1 + config.tolerance_pct / 100)

  while (iterations < config.max_iterations) {
    iterations++

    try {
      const routeOptions: RouteRequest = {
        waypoints: currentWaypoints,
        surface_preferences: config.surface_preferences as RouteRequestSurface,
        elevation_preference: config.elevation_preference,
        lighting_required: config.lighting_required,
        time_of_day: config.time_of_day,
        exclude_locations: config.exclude_locations,
        units: 'miles' as const,
      }

      // For loops, route each leg separately with heading constraints so Valhalla
      // follows the perimeter. For out-and-back, use a single global route.
      const routed = config.use_loop_headings
        ? await requestLoopRoute(routeOptions)
        : await requestRoute(routeOptions)

      const route = await cleanUpRouteSpurs(routed, routeOptions, {
        is_loop: config.use_loop_headings,
        protected_points: currentWaypoints,
      })

      const distance = route.distance
      const distanceError = Math.abs(distance - config.target_distance_miles)

      if (distanceError < bestDistanceError) {
        bestDistanceError = distanceError
        bestRoute = route
        bestWaypoints = currentWaypoints
      }

      if (distance >= minDistance && distance <= maxDistance) {
        return {
          route,
          waypoints: currentWaypoints,
          iterations,
          final_distance: distance,
          within_tolerance: true,
        }
      }

      // Dampened proportional scale — more aggressive (0.75) for faster convergence.
      // Road distance scales roughly linearly with waypoint radius.
      const rawRatio = config.target_distance_miles / distance
      const dampening = 0.75
      const scaleFactor = 1 + (rawRatio - 1) * dampening

      const [scaleCenterLat, scaleCenterLng] = config.use_loop_headings
        ? getLoopScaleCenter(currentWaypoints)
        : [config.center_lat, config.center_lng]

      currentWaypoints = scaleWaypoints(
        currentWaypoints,
        scaleCenterLat,
        scaleCenterLng,
        scaleFactor
      )
    } catch (error) {
      console.error(`Loop iteration ${iterations} failed:`, error)
      // If routing fails (waypoint in unroutable area), perturb and retry
      currentWaypoints = perturbWaypoints(currentWaypoints, config.random ?? Math.random)
    }
  }

  if (!bestRoute) {
    throw new Error(
      `Failed to generate a route after ${config.max_iterations} iterations`
    )
  }

  return {
    route: bestRoute,
    waypoints: bestWaypoints,
    iterations,
    final_distance: bestRoute.distance,
    within_tolerance: false,
  }
}

/**
 * Apply a small random offset to each intermediate waypoint.
 * Used to escape situations where a waypoint lands in an unroutable area.
 */
function perturbWaypoints(
  waypoints: [number, number][],
  random: () => number
): [number, number][] {
  return waypoints.map(([lat, lng], i) => {
    if (i === 0 || i === waypoints.length - 1) return [lat, lng] as [number, number]
    // ~200 meter random offset
    const perturbLat = lat + (random() - 0.5) * 0.004
    const perturbLng = lng + (random() - 0.5) * 0.004
    return [perturbLat, perturbLng] as [number, number]
  })
}

function getLoopScaleCenter(waypoints: [number, number][]): [number, number] {
  const inner = waypoints.slice(1, -1)
  if (inner.length === 0) return waypoints[0]

  let latSum = 0
  let lngSum = 0
  for (const [lat, lng] of inner) {
    latSum += lat
    lngSum += lng
  }

  return [latSum / inner.length, lngSum / inner.length]
}

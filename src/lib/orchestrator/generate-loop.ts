import { generateLoopWaypoints } from './waypoint-generator'
import { adjustLoopDistance } from './distance-adjuster'
import { buildRouteSeed, createSeededRandom } from './seeded-rng'
import { assembleRouteResponse } from './route-assembler'
import { getElevationProfile } from '../scoring/elevation'
import { measureBacktrackRatio } from '../scoring/loop-quality'
import { scoreRoute } from '../scoring/score-route'
import { validateRoute } from '../scoring/validate-route'
import { classifyRoute } from '../scoring/surface-classifier'
import type {
  GenerateRouteRequest,
  GenerateRouteResponse,
  GeneratedRoute,
  LoopAttemptDebug,
  LoopConfig,
} from '../types'

const MAX_LOOP_ATTEMPTS = 6
const MAX_DISTANCE_ITERATIONS = 8
const MAX_RETURNED_OPTIONS = 5

interface CandidateRoute {
  route: GeneratedRoute
  attempt: number
  validation_passed: boolean
  within_tolerance: boolean
  distance_error_miles: number
  backtrack_ratio: number
  overall_score: number
}

/**
 * Generate a running loop route from parsed and geocoded request params.
 *
 * Strategy:
 * 1. Extract distance, surface, and constraint params.
 * 2. Attempt up to MAX_LOOP_ATTEMPTS times with different seeded waypoint shapes.
 * 3. For each attempt, iteratively scale waypoints to hit the target distance.
 * 4. Score and validate the result — retry on hard failures (highway use, avoided roads).
 * 5. Return the best result; stop early if within tolerance and validation passes.
 */
export async function generateLoop(
  request: GenerateRouteRequest
): Promise<GenerateRouteResponse> {
  const { parsed, start, geocoded_constraints: constraints, interpretation } = request

  const distance = parsed.distance as Record<string, unknown> | undefined
  const targetDistance = extractTargetDistance(distance)
  const tolerancePct = (distance?.tolerance_pct as number) ?? 10
  const optionDistanceToleranceMiles = getOptionDistanceToleranceMiles(targetDistance)

  const surfacePrefs = (
    parsed.surface_preferences ?? parsed.surfacePreferences
  ) as Record<string, unknown> | undefined
  const elevationPref = (
    parsed.elevation_preference ?? parsed.elevation ?? parsed.elevationPreference
  ) as string | undefined
  const lightingRequired = (
    parsed.lighting_required ?? parsed.lightingRequired
  ) as boolean | undefined
  const timeOfDay = (
    parsed.time_of_day ?? parsed.timeOfDay
  ) as string | null | undefined

  const attractPoints: [number, number][] = []
  const repelPoints: [number, number][] = []
  const excludeLocations: [number, number][] = []

  for (const place of constraints?.stay_near ?? []) {
    attractPoints.push([place.location.lat, place.location.lng])
  }
  for (const place of constraints?.include_places ?? []) {
    attractPoints.push([place.location.lat, place.location.lng])
  }
  for (const place of constraints?.avoid_places ?? []) {
    repelPoints.push([place.location.lat, place.location.lng])
    excludeLocations.push([place.location.lat, place.location.lng])
  }
  for (const road of constraints?.avoid_roads ?? []) {
    const centerLat = (road.bbox[1] + road.bbox[3]) / 2
    const centerLng = (road.bbox[0] + road.bbox[2]) / 2
    repelPoints.push([centerLat, centerLng])
  }

  let lastFailures: string[] = []
  let totalIterations = 0
  const loopAttempts: LoopAttemptDebug[] = []
  const candidateRoutes: CandidateRoute[] = []
  const baseSeed = buildRouteSeed(
    {
      parsed,
      start,
      geocoded_constraints: constraints,
    },
    'loop'
  )

  for (let attempt = 0; attempt < MAX_LOOP_ATTEMPTS; attempt++) {
    try {
      const attemptSeed = `${baseSeed}:attempt:${attempt + 1}`
      const waypointRandom = createSeededRandom(`${attemptSeed}:waypoints`)
      const adjustRandom = createSeededRandom(`${attemptSeed}:adjust`)
      const headingBias = attempt === 0 ? undefined : (attempt * 137.5) % 360

      // Each leg is routed as an independent Valhalla call with heading
      // constraint, so 4-5 waypoints (= 5-6 legs of ~2 mi each) is optimal.
      // Too many creates short legs that zigzag; too few gives less shape control.
      const baseWaypoints = targetDistance > 10 ? 5 : 4
      const numWaypoints = Math.min(baseWaypoints + attempt, 8)

      const spreadMultiplier = 1.0 + attempt * 0.15

      const loopConfig: LoopConfig = {
        start_lat: start.lat,
        start_lng: start.lng,
        target_distance_miles: targetDistance,
        tolerance_pct: tolerancePct,
        num_waypoints: numWaypoints,
        heading_bias: headingBias,
        spread_multiplier: spreadMultiplier,
        attract_points: attractPoints.length > 0 ? attractPoints : undefined,
        repel_points: repelPoints.length > 0 ? repelPoints : undefined,
        exclude_locations: excludeLocations.length > 0 ? excludeLocations : undefined,
        surface_preferences: surfacePrefs,
        elevation_preference: elevationPref,
        lighting_required: lightingRequired,
        time_of_day: timeOfDay,
        random: waypointRandom,
      }

      const waypoints = generateLoopWaypoints(loopConfig)

      const adjusted = await adjustLoopDistance({
        waypoints,
        center_lat: start.lat,
        center_lng: start.lng,
        target_distance_miles: targetDistance,
        tolerance_pct: tolerancePct,
        max_iterations: MAX_DISTANCE_ITERATIONS,
        surface_preferences: surfacePrefs,
        elevation_preference: elevationPref,
        lighting_required: lightingRequired,
        time_of_day: timeOfDay,
        exclude_locations: excludeLocations.length > 0 ? excludeLocations : undefined,
        use_loop_headings: true,
        random: adjustRandom,
      })

      totalIterations += adjusted.iterations

      // Fetch elevation and classify surfaces in parallel
      const [elevation, { breakdown }] = await Promise.all([
        getElevationProfile(adjusted.route.coordinates, adjusted.route.distance),
        Promise.resolve(classifyRoute(adjusted.route.segments)),
      ])

      // Score the route
      const score = scoreRoute(adjusted.route, {
        surface_preferences: surfacePrefs as Record<string, unknown>,
        elevation_preference: elevationPref,
        avoid_road_names: constraints?.avoid_roads?.map((r) => r.name),
        stay_near_names: constraints?.stay_near?.map((p) => p.name),
        lighting_required: lightingRequired,
        elevation,
      })

      const candidate = assembleRouteResponse(
        adjusted.route,
        adjusted.waypoints,
        totalIterations,
        interpretation,
        elevation,
        score,
        breakdown
      )

      const distanceError = Math.abs(adjusted.final_distance - targetDistance)
      const validation = validateRoute(score)
      const backtrackRatio = measureBacktrackRatio(adjusted.route)
      lastFailures = validation.failures

      const attemptDebug: LoopAttemptDebug = {
        attempt: attempt + 1,
        num_waypoints: numWaypoints,
        spread_multiplier: spreadMultiplier,
        distance_miles: adjusted.final_distance,
        distance_error_miles: distanceError,
        within_tolerance: adjusted.within_tolerance,
        backtrack_ratio: backtrackRatio,
        validation_passed: validation.passed,
        should_retry: validation.should_retry,
        failures: validation.failures,
        warnings: validation.warnings,
      }
      loopAttempts.push(attemptDebug)

      console.log(
        '[loop-debug]',
        JSON.stringify({
          ...attemptDebug,
          total_iterations: totalIterations,
        })
      )

      if (candidate.route) {
        candidateRoutes.push({
          route: candidate.route,
          attempt: attempt + 1,
          validation_passed: validation.passed,
          within_tolerance: adjusted.within_tolerance,
          distance_error_miles: distanceError,
          backtrack_ratio: backtrackRatio,
          overall_score: score.overall,
        })
      }

      if (!validation.passed && validation.should_retry) {
        console.log(`Loop attempt ${attempt + 1} failed validation: ${validation.failures.join(', ')}`)
        continue
      }
    } catch (error) {
      console.error(`Loop attempt ${attempt + 1} failed:`, error)
    }
  }

  const rankedCandidates = candidateRoutes
    .filter((candidate) => candidate.distance_error_miles <= optionDistanceToleranceMiles)
    .sort((a, b) => {
      if (a.validation_passed !== b.validation_passed) {
        return a.validation_passed ? -1 : 1
      }
      if (a.within_tolerance !== b.within_tolerance) {
        return a.within_tolerance ? -1 : 1
      }
      if (a.backtrack_ratio !== b.backtrack_ratio) {
        return a.backtrack_ratio - b.backtrack_ratio
      }
      if (a.distance_error_miles !== b.distance_error_miles) {
        return a.distance_error_miles - b.distance_error_miles
      }
      return b.overall_score - a.overall_score
    })
    .slice(0, MAX_RETURNED_OPTIONS)

  if (rankedCandidates.length === 0) {
    return {
      success: false,
      route: null,
      iterations: totalIterations,
      error:
        lastFailures.length > 0
          ? `Could not generate a true loop close enough to ${targetDistance.toFixed(1)} miles. Showing routes farther than +/-${optionDistanceToleranceMiles.toFixed(1)} miles is disabled. ${lastFailures.join('; ')}`
          : `Could not generate a true loop close enough to ${targetDistance.toFixed(1)} miles. Showing routes farther than +/-${optionDistanceToleranceMiles.toFixed(1)} miles is disabled.`,
      debug: {
        loop_attempts: loopAttempts,
      },
    }
  }

  const [selected, ...alternatives] = rankedCandidates

  return {
    success: true,
    route: selected.route,
    alternatives: alternatives.map((candidateRoute) => candidateRoute.route),
    iterations: totalIterations,
    debug: {
      selected_attempt: selected.attempt,
      loop_attempts: loopAttempts,
    },
  }
}

function extractTargetDistance(
  distance: Record<string, unknown> | undefined
): number {
  if (!distance) return 5

  if (typeof distance.min_miles === 'number' && typeof distance.max_miles === 'number') {
    return (distance.min_miles + distance.max_miles) / 2
  }

  if (typeof distance.target_miles === 'number') {
    return distance.target_miles
  }

  if (typeof distance.value === 'number') {
    const unit = distance.unit as string | undefined
    if (unit === 'kilometers' || unit === 'km') return distance.value * 0.621371
    return distance.value
  }

  if (typeof distance === 'number') return distance

  return 5
}

function getOptionDistanceToleranceMiles(targetDistance: number): number {
  return Math.max(0.25, Math.min(0.5, targetDistance * 0.05))
}

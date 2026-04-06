import { pointAtDistance, bearing } from './geo-utils'
import { adjustLoopDistance } from './distance-adjuster'
import { buildRouteSeed, createSeededRandom } from './seeded-rng'
import { assembleRouteResponse } from './route-assembler'
import { getElevationProfile } from '../scoring/elevation'
import { scoreRoute } from '../scoring/score-route'
import { classifyRoute } from '../scoring/surface-classifier'
import type { GenerateRouteRequest, GenerateRouteResponse } from '../types'

const MAX_DISTANCE_ITERATIONS = 8

/**
 * Generate an out-and-back route.
 *
 * Strategy:
 * 1. Pick a heading (toward stay_near attraction if available, otherwise seeded)
 * 2. Place a turnaround point at an estimated half-distance (adjusted for circuity)
 * 3. Iteratively adjust the turnaround distance until total route ≈ target
 * 4. Score and assemble the response
 */
export async function generateOutAndBack(
  request: GenerateRouteRequest
): Promise<GenerateRouteResponse> {
  const { parsed, start, geocoded_constraints: constraints, interpretation } = request
  const baseSeed = buildRouteSeed(
    {
      parsed,
      start,
      geocoded_constraints: constraints,
    },
    'out_and_back'
  )
  const headingRandom = createSeededRandom(`${baseSeed}:heading`)
  const adjustRandom = createSeededRandom(`${baseSeed}:adjust`)

  const distance = parsed.distance as Record<string, unknown> | undefined
  const targetMiles = extractTargetDistance(distance)
  const tolerancePct = (distance?.tolerance_pct as number) ?? 10

  // Conservative circuity estimate — roads add ~20-30% over straight-line.
  // Starting slightly oversized lets the distance adjuster scale down,
  // which converges faster than scaling up.
  const circuityFactor = 1.3
  const straightLineHalf = targetMiles / 2 / circuityFactor

  let heading = headingRandom() * 360
  const stayNear = constraints?.stay_near
  if (stayNear && stayNear.length > 0) {
    heading = bearing(start.lat, start.lng, stayNear[0].location.lat, stayNear[0].location.lng)
  }

  const [turnLat, turnLng] = pointAtDistance(start.lat, start.lng, heading, straightLineHalf)

  const waypoints: [number, number][] = [
    [start.lat, start.lng],
    [turnLat, turnLng],
    [start.lat, start.lng],
  ]

  const surfacePrefs = (
    parsed.surface_preferences ?? parsed.surfacePreferences
  ) as { prefer?: string[]; preferred?: string[]; acceptable?: string[]; avoid?: string[] } | undefined
  const elevationPref = (
    parsed.elevation_preference ?? parsed.elevation ?? parsed.elevationPreference
  ) as string | undefined
  const lightingRequired = (
    parsed.lighting_required ?? parsed.lightingRequired
  ) as boolean | undefined
  const timeOfDay = (
    parsed.time_of_day ?? parsed.timeOfDay
  ) as string | null | undefined

  const adjusted = await adjustLoopDistance({
    waypoints,
    center_lat: start.lat,
    center_lng: start.lng,
    target_distance_miles: targetMiles,
    tolerance_pct: tolerancePct,
    max_iterations: MAX_DISTANCE_ITERATIONS,
    surface_preferences: surfacePrefs as Record<string, unknown>,
    elevation_preference: elevationPref,
    lighting_required: lightingRequired,
    time_of_day: timeOfDay,
    random: adjustRandom,
  })

  const [elevation, { breakdown }] = await Promise.all([
    getElevationProfile(adjusted.route.coordinates, adjusted.route.distance),
    Promise.resolve(classifyRoute(adjusted.route.segments)),
  ])

  const score = scoreRoute(adjusted.route, {
    surface_preferences: surfacePrefs,
    elevation_preference: elevationPref,
    avoid_road_names: constraints?.avoid_roads?.map((r) => r.name),
    stay_near_names: constraints?.stay_near?.map((p) => p.name),
    lighting_required: lightingRequired,
    elevation,
  })

  return assembleRouteResponse(
    adjusted.route,
    adjusted.waypoints,
    adjusted.iterations,
    interpretation,
    elevation,
    score,
    breakdown
  )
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

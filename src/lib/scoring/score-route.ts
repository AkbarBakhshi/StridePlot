import type { RouteResult } from '../routing/route-result'
import type { RouteScore, ElevationProfile } from '../types'
import { classifySegment } from './surface-classifier'
import { analyzeOverlap } from './loop-quality'
import { nameRefersTo } from '../road-names'
import { formatDistance, type DistanceUnit } from '../units'

interface ScoringContext {
  surface_preferences?: {
    prefer?: string[]
    preferred?: string[]
    acceptable?: string[]
    avoid?: string[]
  }
  elevation_preference?: string
  avoid_road_names?: string[]
  stay_near_names?: string[]
  lighting_required?: boolean
  elevation?: ElevationProfile
  /** False for out-and-back and point-to-point routes, where retracing is expected. Default true. */
  expect_loop?: boolean
  /** Stops the runner asked for; retracing to reach them isn't doubling back. */
  detour_points?: Array<{ lat: number; lng: number }>
  /** Unit for distances in warnings. Default miles. */
  units?: DistanceUnit
}

/**
 * Score a route on five quality dimensions (each 0–100).
 * Overall is a weighted average. Weights reflect what matters most for runners.
 */
export function scoreRoute(route: RouteResult, context: ScoringContext): RouteScore {
  const warnings: string[] = []
  const failures: string[] = []

  const surfaceScore = scoreSurfaceQuality(route, context, warnings, failures)
  const safetyScore = scoreSafety(route, warnings, failures, context.units)
  const preferenceScore = scorePreferenceMatch(route, context, warnings, failures)
  const elevationScore = scoreElevationMatch(context, warnings)
  const continuityScore = scoreContinuity(route, warnings)

  // Mid-route retracing (spurs, dead ends, doubling back) is penalised hard. Sharing a
  // stretch at the start and end is the acceptable way to overlap: the two passes are
  // as far apart in the run as possible, so it only matters once it dominates the route.
  if (context.expect_loop !== false) {
    const overlap = analyzeOverlap(route, context.detour_points)
    // A pure out-and-back retraces everything. Only the middle of that counts as "mid-run"
    // (the ends look like a shared stem), so quote the whole retraced share, not the middle.
    if (overlap.total_ratio > 0.5) {
      failures.push(
        `You run the same roads both ways for ~${Math.round(overlap.total_ratio * 100)}% of this route — more out-and-back than loop`
      )
    } else if (overlap.mid_ratio > 0.05) {
      failures.push(
        `Route doubles back on itself for ~${Math.round(overlap.mid_ratio * 100)}% of its path mid-run`
      )
    } else if (overlap.mid_ratio > 0.02) {
      warnings.push(
        `Route has some overlapping sections mid-run (~${Math.round(overlap.mid_ratio * 100)}%)`
      )
    }

    const sharedMiles = (overlap.stem_ratio * route.distance) / 2
    if (overlap.total_ratio <= 0.5 && overlap.stem_ratio > 0.3) {
      failures.push(
        `Route starts and ends on the same ${formatDistance(sharedMiles, context.units)} stretch — more out-and-back than loop`
      )
    } else if (overlap.total_ratio <= 0.5 && overlap.stem_ratio > 0.15) {
      warnings.push(`Route starts and ends on the same ${formatDistance(sharedMiles, context.units)} stretch`)
    }
  }

  const overall = Math.round(
    surfaceScore * 0.30 +
    safetyScore * 0.30 +
    preferenceScore * 0.20 +
    elevationScore * 0.10 +
    continuityScore * 0.10
  )

  return {
    overall,
    dimensions: {
      surface_quality: surfaceScore,
      safety: safetyScore,
      preference_match: preferenceScore,
      elevation_match: elevationScore,
      continuity: continuityScore,
    },
    warnings,
    failures,
  }
}

function scoreSurfaceQuality(
  route: RouteResult,
  context: ScoringContext,
  warnings: string[],
  failures: string[]
): number {
  const prefs = context.surface_preferences
  const prefer = prefs?.prefer ?? prefs?.preferred ?? []
  const avoid = prefs?.avoid ?? []

  let score = 70
  let avoidedMiles = 0
  let preferredMiles = 0
  let totalMiles = 0

  for (const segment of route.segments) {
    const { surface_type } = classifySegment(segment)
    totalMiles += segment.distance
    if (prefer.includes(surface_type)) preferredMiles += segment.distance
    if (avoid.includes(surface_type)) avoidedMiles += segment.distance
  }

  if (totalMiles > 0) {
    score += (preferredMiles / totalMiles) * 25
    const avoidedPct = avoidedMiles / totalMiles
    score -= avoidedPct * 50

    if (avoidedPct > 0.2) {
      warnings.push(`${Math.round(avoidedPct * 100)}% of route is on avoided surface types`)
    }
    if (avoidedPct > 0.4) {
      failures.push('More than 40% of route is on avoided surface types')
    }
  }

  return Math.max(0, Math.min(100, Math.round(score)))
}

function scoreSafety(
  route: RouteResult,
  warnings: string[],
  failures: string[],
  units: DistanceUnit = 'mi'
): number {
  let score = 100
  let highwayMiles = 0
  let primaryRoadMiles = 0
  const highwayNames: string[] = []

  for (const segment of route.segments) {
    const { surface_type } = classifySegment(segment)
    if (surface_type === 'highway') {
      highwayMiles += segment.distance
      if (segment.name && segment.name !== 'Unnamed') highwayNames.push(segment.name)
    }
    if (surface_type === 'primary_road') primaryRoadMiles += segment.distance
  }

  if (highwayMiles > 0) {
    score -= 40
    const names = [...new Set(highwayNames)].join(', ')
    warnings.push(`Route includes ${formatDistance(highwayMiles, units)} on highways${names ? `: ${names}` : ''}`)
    if (highwayMiles > 0.5) {
      failures.push(`Route uses ${formatDistance(highwayMiles, units)} of highway`)
    }
  }

  if (primaryRoadMiles > route.distance * 0.3) {
    score -= 20
    warnings.push(
      `${Math.round((primaryRoadMiles / route.distance) * 100)}% of route is on primary roads`
    )
  }

  return Math.max(0, Math.min(100, score))
}

function scorePreferenceMatch(
  route: RouteResult,
  context: ScoringContext,
  warnings: string[],
  failures: string[]
): number {
  let score = 80

  if (context.avoid_road_names) {
    for (const avoidName of context.avoid_road_names) {
      for (const segment of route.segments) {
        if (nameRefersTo(segment.name, avoidName)) {
          score -= 30
          failures.push(`Route uses ${segment.name}, which you asked to avoid`)
          break
        }
      }
    }
  }

  if (context.stay_near_names && context.stay_near_names.length > 0) {
    let found = 0
    for (const nearName of context.stay_near_names) {
      if (route.segments.some((s) => nameRefersTo(s.name, nearName))) found++
    }
    score += (found / context.stay_near_names.length) * 15
    if (found === 0) {
      warnings.push(`Route doesn't pass near: ${context.stay_near_names.join(', ')}`)
    }
  }

  return Math.max(0, Math.min(100, Math.round(score)))
}

function scoreElevationMatch(context: ScoringContext, warnings: string[]): number {
  if (!context.elevation || !context.elevation_preference || context.elevation_preference === 'no_preference') {
    return 80
  }

  const lastPoint = context.elevation.points[context.elevation.points.length - 1]
  const totalMiles = lastPoint?.distance_miles || 1
  const gainPerMile = context.elevation.total_gain_ft / totalMiles
  // ft per mile, or m per km (×0.3048 / 1.609).
  const rate =
    context.units === 'km' ? `${Math.round(gainPerMile * 0.1894)} m/km` : `${Math.round(gainPerMile)} ft/mile`

  switch (context.elevation_preference) {
    case 'flat':
      if (gainPerMile < 30) return 95
      if (gainPerMile < 60) return 70
      warnings.push(`Route has ${rate} elevation change (you wanted flat)`)
      return 40

    case 'rolling':
    case 'mixed':
      if (gainPerMile >= 30 && gainPerMile <= 80) return 90
      return 60

    case 'hilly':
      if (gainPerMile >= 80) return 90
      if (gainPerMile >= 50) return 70
      warnings.push(`Route is flatter than requested (${rate})`)
      return 50

    default:
      return 80
  }
}

function scoreContinuity(route: RouteResult, warnings: string[]): number {
  let score = 100
  let awkwardTransitions = 0

  for (let i = 1; i < route.segments.length; i++) {
    const prev = classifySegment(route.segments[i - 1]).surface_type
    const curr = classifySegment(route.segments[i]).surface_type
    if (
      (prev === 'trail' && (curr === 'highway' || curr === 'primary_road')) ||
      ((prev === 'highway' || prev === 'primary_road') && curr === 'trail')
    ) {
      awkwardTransitions++
    }
  }

  if (awkwardTransitions > 4) {
    score -= 30
    warnings.push(`Route has ${awkwardTransitions} sudden surface changes`)
  } else if (awkwardTransitions > 2) {
    score -= 15
  }

  return Math.max(0, Math.min(100, score))
}

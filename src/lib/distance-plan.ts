import { formatNumber, unitName, type DistanceUnit } from './units'

/**
 * Turns the distance a runner asked for — one number, a range, or a single bound —
 * into a target to fit routes to and a window of lengths worth offering.
 */

export const DEFAULT_MILES = 5
export const MIN_ROUTE_MILES = 0.25
export const MAX_ROUTE_MILES = 50

/** "Under 3 miles" aims here (share of the bound) and accepts down to the floor. */
const UNDER_TARGET = 0.85
const UNDER_FLOOR = 0.6
/** "At least 6 miles" aims here (share of the bound) and accepts up to the ceiling. */
const OVER_TARGET = 1.1
const OVER_CEILING = 1.35
/** A route 0.04 mi past a bound still reads as that bound. */
const BOUND_SLACK_MILES = 0.05

export interface DistancePlan {
  /** What candidates are fitted to. */
  targetMiles: number
  /** Routes outside [minMiles, maxMiles] aren't offered. */
  minMiles: number
  maxMiles: number
  /** The runner gave a range or a bound, so any length inside the window is as good as another. */
  isRange: boolean
  /** No usable distance was given; DEFAULT_MILES was assumed. */
  assumed: boolean
  /** The ask as it reads in a message: "5 mi", "4–8 mi", "under 3 mi", "at least 6 mi". */
  label: string
}

/** How far from a single requested distance an option may be and still be offered. */
export function getOptionDistanceToleranceMiles(targetDistance: number): number {
  return Math.max(0.25, Math.min(0.5, targetDistance * 0.05))
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function planDistance(distance: unknown, unit: DistanceUnit = 'mi'): DistancePlan {
  const formatMiles = (miles: number) => formatNumber(miles, unit, { trim: true })
  const spec = (distance && typeof distance === 'object' ? distance : {}) as Record<string, unknown>
  // Older requests carried { value, unit }.
  const legacy = positive(spec.value)
  const legacyMiles = legacy != null && (spec.unit === 'kilometers' || spec.unit === 'km') ? legacy * 0.621371 : legacy
  const target = positive(spec.target_miles) ?? legacyMiles ?? positive(distance)
  let min = positive(spec.min_miles)
  let max = positive(spec.max_miles)
  if (min != null && max != null && min > max) [min, max] = [max, min]

  if (min == null && max == null) {
    const targetMiles = target ?? DEFAULT_MILES
    const tolerance = getOptionDistanceToleranceMiles(targetMiles)
    return {
      targetMiles,
      minMiles: targetMiles - tolerance,
      maxMiles: targetMiles + tolerance,
      isRange: false,
      assumed: target == null,
      label: `${formatMiles(targetMiles)} ${unit}`,
    }
  }

  const low = min ?? max! * UNDER_FLOOR
  const high = max ?? min! * OVER_CEILING
  const preferred =
    target ?? (min != null && max != null ? (min + max) / 2 : max != null ? max * UNDER_TARGET : min! * OVER_TARGET)
  const targetMiles = Math.min(high, Math.max(low, preferred))
  // A narrow range ("5 to 5.2") still gets the leeway a single distance would.
  const tolerance = getOptionDistanceToleranceMiles(targetMiles)
  return {
    targetMiles,
    minMiles: Math.min(low - BOUND_SLACK_MILES, targetMiles - tolerance),
    maxMiles: Math.max(high + BOUND_SLACK_MILES, targetMiles + tolerance),
    isRange: true,
    assumed: false,
    label:
      min != null && max != null
        ? `${formatMiles(min)}–${formatMiles(max)} ${unit}`
        : max != null
          ? `under ${formatMiles(max)} ${unit}`
          : `at least ${formatMiles(min!)} ${unit}`,
  }
}

/** Why this distance can't be planned, or null when it can. */
export function distanceProblem(plan: DistancePlan, unit: DistanceUnit = 'mi'): string | null {
  if (plan.targetMiles < MIN_ROUTE_MILES) {
    return `That's shorter than I can plan a route for — ask for at least ${unit === 'km' ? '400 m' : 'a quarter mile'}.`
  }
  if (plan.targetMiles > MAX_ROUTE_MILES) {
    return `I can plan runs up to ${formatNumber(MAX_ROUTE_MILES, unit, { digits: 0 })} ${unitName(unit)}${unit === 'km' ? '' : 's'}, and ${plan.label} is beyond that. Try a shorter distance.`
  }
  return null
}

/** Miles by which a route falls outside the window the runner would accept; 0 inside it. */
export function milesOutsideWindow(plan: DistancePlan, miles: number): number {
  return Math.max(0, plan.minMiles - miles, miles - plan.maxMiles)
}

/** Ranking distance: off the target for a single distance, outside the window for a range. */
export function distanceError(plan: DistancePlan, miles: number): number {
  return plan.isRange ? milesOutsideWindow(plan, miles) : Math.abs(miles - plan.targetMiles)
}

/** Targets spread across a range so its options differ in length; the one target otherwise. */
export function spreadTargets(plan: DistancePlan, count: number, margin: number): number[] {
  const low = plan.minMiles + margin
  const high = plan.maxMiles - margin
  if (!plan.isRange || count < 2 || high - low < margin) return Array.from({ length: count }, () => plan.targetMiles)
  return Array.from({ length: count }, (_, i) => low + ((high - low) * (i + 0.5)) / count)
}

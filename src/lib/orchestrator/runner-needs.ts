import type { RouteResult } from '../routing/route-result'
import { countStops, longestDryStretch, stopZones, usableStops } from '../route-amenities'
import { stopCost, summarizeStops } from '../route-stops'
import type { RunnerNeeds } from '../types'
import { formatDistance, formatMarker, type DistanceUnit } from '../units'

export const NO_RUNNER_NEEDS: RunnerNeeds = {
  minimize_stops: false,
  uninterrupted_miles: null,
  water: false,
  restroom: false,
  restroom_stops: null,
  water_stops: null,
  restroom_within_miles: null,
  max_miles_between_water: null,
  prefer_shade: false,
  prefer_new: false,
  prefer_lit: false,
}

export function readRunnerNeeds(parsed: Record<string, unknown>): RunnerNeeds {
  const needs = { ...NO_RUNNER_NEEDS, ...(parsed.runner_needs as Partial<RunnerNeeds> | undefined) }
  if (needs.uninterrupted_miles) needs.minimize_stops = true
  if (needs.max_miles_between_water) needs.water = true
  if (needs.restroom_within_miles) needs.restroom = true
  if (needs.restroom_stops) needs.restroom = true
  if (needs.water_stops) needs.water = true
  return needs
}

export function hasRunnerNeeds(needs: RunnerNeeds): boolean {
  return Object.entries(needs).some(([, value]) => value !== false && value !== null)
}

export interface NeedsContext {
  needs: RunnerNeeds
  /** Water/restroom data for the area; null when it couldn't be loaded. */
  amenities: { water: number; restroom: number } | null
  /** Running distance from the start to the closest restroom, when it was routed. */
  closest_restroom_miles?: number | null
  /** Set when shade matters: asked for (weight 2) or hot out (weight 1). */
  shade: { available: boolean; weight: number } | null
  /** Whether the runner's history was sent; needed to judge "somewhere new". */
  has_run_history: boolean
  /** Set when the runner asked for lit streets; `available` is false without the lighting file. */
  lighting?: { available: boolean } | null
  /** Unit for distances in warnings. Default miles. */
  units?: DistanceUnit
}

/** Route measurements the needs are judged on, beyond the route itself. */
export interface NeedsMeasurements {
  /** Share of the route under tree cover, 0–1; null when not measured. */
  shade_share: number | null
  /** Share of the route on ground the runner has covered before, 0–1; null without history. */
  familiar_share: number | null
  /** Share of the route on streets mapped as lit, 0–1; null when not measured. */
  lit_share?: number | null
}

const MOSTLY_FAMILIAR = 0.7
/** Each 25% less familiar ground moves a route up one ranking bucket. */
const NOVELTY_WEIGHT = 2

const LITTLE_SHADE = 0.15
/** Below this share on streets mapped as lit, a request for lit streets is reported as unmet. */
const LITTLE_LIGHT = 0.4
/** Lit streets asked for: each 50% less lit ground moves a route up one ranking bucket. */
const LIGHT_WEIGHT = 2

export interface NeedsAssessment {
  /** Lower is better; 0 when every need is met or none were asked for. */
  penalty: number
  /** Unmet needs, shown to the runner. */
  warnings: string[]
}

/** A need the route clearly misses outweighs any amount of "slightly better" on other needs. */
const UNMET = 10
const DRY_STRETCH_SLACK_MILES = 0.25
const EARLY_STOP_SLACK_MILES = 0.25

/** A note about something the runner asked for and didn't fully get: a stop, a place, a road to avoid, shade… */
export function isRequestCaveat(text: string): boolean {
  return /restroom|water fountain|without water|doesn't pass|you wanted|than requested|asked to avoid|marked to avoid|shade|run before|import your runs|mapped as lit|lighting data/i.test(
    text
  )
}

const LEAD_CAVEATS = 3

/**
 * Everything worth telling the runner about a route, most relevant first: what they
 * asked for and didn't get, then a distance compromise, then other failures and warnings.
 */
export function routeNotes(failures: string[], warnings: string[]): string[] {
  const asked = [...warnings, ...failures].filter(isRequestCaveat)
  const length = warnings.filter((warning) => warning.includes('you asked for'))
  return [...new Set([...asked, ...length, ...failures, ...warnings])]
}

/** The few notes that go in the chat reply; the route card lists them all. */
export function leadCaveats(failures: string[], warnings: string[]): string[] {
  return routeNotes(failures, warnings).slice(0, LEAD_CAVEATS)
}

export function assessRunnerNeeds(
  route: RouteResult,
  ctx: NeedsContext,
  measured: NeedsMeasurements = { shade_share: null, familiar_share: null }
): NeedsAssessment {
  const { needs } = ctx
  const distance = (miles: number) => formatDistance(miles, ctx.units)
  const asked = (miles: number) => formatDistance(miles, ctx.units, { trim: true })
  const warnings: string[] = []
  let penalty = 0

  if (route.pois && (needs.minimize_stops || needs.uninterrupted_miles)) {
    const stops = summarizeStops(route.pois, route.distance)
    if (needs.minimize_stops) penalty += stopCost(stops) / Math.max(route.distance, 1)
    if (needs.uninterrupted_miles && stops.longest_uninterrupted_miles < needs.uninterrupted_miles) {
      penalty += UNMET
      warnings.push(
        `Longest stop-free stretch is ${distance(stops.longest_uninterrupted_miles)} (you wanted ${asked(needs.uninterrupted_miles)})`
      )
    }
  }

  if (needs.water || needs.restroom) {
    const amenityCheck = assessAmenities(route, ctx)
    penalty += amenityCheck.penalty
    warnings.push(...amenityCheck.warnings)
  }

  if (ctx.shade) {
    if (!ctx.shade.available) {
      if (needs.prefer_shade) warnings.push("Shade data isn't available, so shade wasn't considered")
    } else if (measured.shade_share != null) {
      penalty += (1 - measured.shade_share) * ctx.shade.weight
      if (needs.prefer_shade && measured.shade_share < LITTLE_SHADE) {
        warnings.push(`Little mapped shade on this route (~${Math.round(measured.shade_share * 100)}%)`)
      }
    }
  }

  if (needs.prefer_lit && ctx.lighting) {
    if (!ctx.lighting.available) {
      warnings.push("Street-lighting data isn't available, so lighting wasn't considered")
    } else if (measured.lit_share != null) {
      penalty += (1 - measured.lit_share) * LIGHT_WEIGHT
      if (measured.lit_share < LITTLE_LIGHT) {
        warnings.push(`Only ~${Math.round(measured.lit_share * 100)}% of this route is on streets mapped as lit`)
      }
    }
  }

  if (needs.prefer_new) {
    if (!ctx.has_run_history) {
      warnings.push("I don't know where you usually run yet — import your runs (GPX) to get routes that are new to you")
    } else if (measured.familiar_share != null) {
      penalty += measured.familiar_share * NOVELTY_WEIGHT
      if (measured.familiar_share > MOSTLY_FAMILIAR) {
        warnings.push(`Mostly on paths you've run before (~${Math.round(measured.familiar_share * 100)}%)`)
      }
    }
  }

  return { penalty, warnings }
}

function assessAmenities(
  route: RouteResult,
  { needs, amenities, closest_restroom_miles, units }: NeedsContext
): NeedsAssessment {
  const distance = (miles: number) => formatDistance(miles, units)
  const asked = (miles: number) => formatDistance(miles, units, { trim: true })
  if (!amenities) {
    return { penalty: 0, warnings: ["Couldn't check for water fountains and restrooms right now"] }
  }
  const warnings: string[] = []
  let penalty = 0
  const pois = route.pois ?? []

  // Only stops a few miles in and before the last stretch count (route-amenities `stopZones`).
  const atEnds = (type: 'water' | 'restroom', early = false) => {
    const all = pois.filter((p) => p.type === type)
    return all.length > 0 && usableStops(all, route.distance, { early }).length === 0
  }
  const endsNote = (what: string, early = false) => {
    const zones = stopZones(route.distance, { early })
    return `The only ${what} on this route is at the start or finish (stops count after ${formatMarker(zones.start, units)} and before the last ${formatDistance(zones.finish, units)})`
  }

  if (needs.water) {
    const passes = countStops(pois, 'water', route.distance)
    if (amenities.water === 0) {
      warnings.push('No public water fountains are mapped near here')
    } else if (passes === 0) {
      penalty += UNMET
      warnings.push(atEnds('water') ? endsNote('water fountain') : 'No water fountain along this route')
    } else {
      const stops = passes
      if (needs.water_stops && stops < needs.water_stops) {
        penalty += (UNMET / 2) * (needs.water_stops - stops)
        warnings.push(`Only ${stops} water stop${stops === 1 ? '' : 's'} along this route (you wanted ${needs.water_stops})`)
      }
      const dry = longestDryStretch(pois, route.distance)
      // Water at mile 5.5 of a 6-mile run barely counts; prefer it spread through the run.
      penalty += dry / Math.max(route.distance, 1)
      if (needs.max_miles_between_water && dry > needs.max_miles_between_water + DRY_STRETCH_SLACK_MILES) {
        penalty += UNMET / 2 + (dry - needs.max_miles_between_water)
        warnings.push(
          `Longest stretch without water is ${distance(dry)} (you wanted water every ${asked(needs.max_miles_between_water)})`
        )
      }
    }
  }

  if (needs.restroom) {
    const within = needs.restroom_within_miles
    // "A restroom in the first 2 miles" wants one early, so only the one at the start itself is left out.
    const early = !!within
    const firstRestroom = usableStops(
      pois.filter((p) => p.type === 'restroom'),
      route.distance,
      { early }
    )[0]
    if (amenities.restroom === 0) {
      warnings.push('No public restrooms are mapped near here')
    } else if (!firstRestroom) {
      penalty += UNMET
      warnings.push(
        atEnds('restroom', early)
          ? endsNote('restroom', early)
          : closest_restroom_miles != null
            ? `No restroom along this route — the closest is ${distance(closest_restroom_miles)} away by path`
            : 'No restroom along this route'
      )
    } else {
      const stops = countStops(pois, 'restroom', route.distance, { early })
      if (needs.restroom_stops && stops < needs.restroom_stops) {
        penalty += (UNMET / 2) * (needs.restroom_stops - stops)
        warnings.push(
          `Only ${stops} restroom stop${stops === 1 ? '' : 's'} along this route (you wanted ${needs.restroom_stops})`
        )
      }
    }
    if (firstRestroom && amenities.restroom > 0 && within && firstRestroom.mile > within + EARLY_STOP_SLACK_MILES) {
      penalty += UNMET / 2 + (firstRestroom.mile - within)
      warnings.push(
        closest_restroom_miles != null && closest_restroom_miles > within + EARLY_STOP_SLACK_MILES
          ? `No restroom in the first ${asked(within)} — the closest is ${distance(closest_restroom_miles)} away by path, and this route reaches it at ${formatMarker(firstRestroom.mile, units)}`
          : `First restroom is at ${formatMarker(firstRestroom.mile, units)} (you wanted one in the first ${asked(within)})`
      )
    }
  }

  return { penalty, warnings }
}

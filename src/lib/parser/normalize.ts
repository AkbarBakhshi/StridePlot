import type { ParsedRouteRequest, PreferenceUpdate } from '@/lib/types'

/** Whether the parser asked to remember or forget anything (the schema always sends the lists). */
export function hasPreferenceUpdate(update: PreferenceUpdate): boolean {
  return (
    update.avoid_roads.length + update.avoid_surfaces.length + update.preferred_surfaces.length + update.forget.length > 0
  )
}

/**
 * The schema has no nullable or optional fields (they make the strict grammar too large),
 * so 0, -1, '' and "none" stand for "not given". The rest of the app uses null or absence.
 */
export function normalizeParsed(parsed: Partial<ParsedRouteRequest>): void {
  const given = (value: unknown, least: number) => (typeof value === 'number' && value >= least ? value : null)
  const stopCount = (value: unknown) => (typeof value === 'number' && value >= 1.5 ? Math.round(value) : null)
  const positive = (value: unknown) => (typeof value === 'number' && value > 0 ? value : undefined)
  if (parsed.start_location) {
    const { type, address, place_name } = parsed.start_location
    parsed.start_location = {
      type,
      ...(address?.trim() ? { address: address.trim() } : {}),
      ...(place_name?.trim() ? { place_name: place_name.trim() } : {}),
    }
  }
  if (parsed.distance) {
    const distance = {
      target_miles: positive(parsed.distance.target_miles),
      min_miles: positive(parsed.distance.min_miles),
      max_miles: positive(parsed.distance.max_miles),
    }
    parsed.distance = Object.fromEntries(Object.entries(distance).filter(([, v]) => v !== undefined))
  }
  if ((parsed.elevation_preference as string) === 'none') parsed.elevation_preference = null
  if ((parsed.time_of_day as string) === 'none') parsed.time_of_day = null
  if (parsed.runner_needs) {
    parsed.runner_needs = {
      ...parsed.runner_needs,
      uninterrupted_miles: given(parsed.runner_needs.uninterrupted_miles, 0.01),
      restroom_within_miles: given(parsed.runner_needs.restroom_within_miles, 0.01),
      max_miles_between_water: given(parsed.runner_needs.max_miles_between_water, 0.01),
      // One stop is what `restroom` / `water` already say; only a count above one is kept.
      restroom_stops: stopCount(parsed.runner_needs.restroom_stops),
      water_stops: stopCount(parsed.runner_needs.water_stops),
    }
  }
  parsed.duration_minutes = given(parsed.duration_minutes, 1)
  parsed.pace_minutes_per_mile = given(parsed.pace_minutes_per_mile, 1)
  parsed.run_day_offset = given(parsed.run_day_offset, 0)
  parsed.run_hour = given(parsed.run_hour, 0)
  // The model sometimes writes the empty string as a pair of quotes.
  const end = typeof parsed.end_location === 'string' ? parsed.end_location.replace(/^["'\s]+|["'\s]+$/g, '') : ''
  parsed.end_location = end || null
}

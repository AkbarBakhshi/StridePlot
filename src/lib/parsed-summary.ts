import { planDistance } from './distance-plan'
import { validPace } from './pace'
import { formatDistance, formatMarker, formatPaceIn, type DistanceUnit } from './units'
import type { ParsedRouteRequest, PreferenceUpdate } from './types'

const DEFAULT_PREFERRED = ['sidewalk', 'greenway', 'trail']
const DEFAULT_AVOID = ['highway', 'primary_road']
const SURFACE_WORDS: Record<string, string> = {
  trail: 'trails',
  greenway: 'greenways',
  sidewalk: 'sidewalks',
  residential: 'residential streets',
  residential_quiet: 'quiet streets',
  primary_road: 'main roads',
  highway: 'highways',
  any: 'any surface',
}
const words = (surfaces: string[]) => surfaces.map((s) => SURFACE_WORDS[s] ?? s).join(', ')
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((item) => b.includes(item))

function describeWhen(parsed: ParsedRouteRequest): string | null {
  const { run_day_offset: day, run_hour: hour, time_of_day: timeOfDay } = parsed
  const dayWord =
    day == null
      ? null
      : day === 0
        ? 'today'
        : day === 1
          ? 'tomorrow'
          : new Date(Date.now() + day * 86_400_000).toLocaleDateString(undefined, { weekday: 'long' })
  const hourWord = typeof hour === 'number' ? `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}` : timeOfDay
  return [dayWord, hourWord].filter(Boolean).join(' ') || null
}

/**
 * What the app understood from a request, as short labels shown with the reply so a
 * misreading is visible before the route is trusted.
 */
export function describeParsed(parsed: ParsedRouteRequest, unit: DistanceUnit = 'mi'): string[] {
  const labels: string[] = []
  const plan = planDistance(parsed.distance, unit)
  const distance = (miles: number) => formatDistance(miles, unit, { trim: true })
  const minutes = parsed.duration_minutes
  labels.push(
    plan.assumed ? `${plan.label} (assumed)` : typeof minutes === 'number' && minutes > 0 ? `${minutes} min ≈ ${plan.label}` : plan.label
  )

  const { constraints } = parsed
  labels.push(
    parsed.end_location
      ? `to ${parsed.end_location}`
      : constraints?.out_and_back
        ? 'out-and-back'
        : constraints?.point_to_point
          ? 'point-to-point'
          : 'loop'
  )

  const preferred = parsed.surface_preferences?.preferred ?? []
  const avoid = parsed.surface_preferences?.avoid ?? []
  if (preferred.length > 0 && !sameSet(preferred, DEFAULT_PREFERRED)) labels.push(`prefer ${words(preferred)}`)
  const extraAvoid = avoid.filter((s) => !DEFAULT_AVOID.includes(s))
  if (extraAvoid.length > 0) labels.push(`no ${words(extraAvoid)}`)

  for (const place of constraints?.include_places ?? []) labels.push(`via ${place}`)
  for (const place of constraints?.stay_near ?? []) labels.push(`near ${place}`)
  for (const road of constraints?.avoid_roads ?? []) labels.push(`avoid ${road}`)
  for (const place of constraints?.avoid_places ?? []) labels.push(`avoid ${place}`)

  if (parsed.elevation_preference && parsed.elevation_preference !== 'mixed') labels.push(parsed.elevation_preference)
  const needs = parsed.runner_needs
  if (needs?.uninterrupted_miles) labels.push(`${distance(needs.uninterrupted_miles)} without stops`)
  else if (needs?.minimize_stops) labels.push('few stops')
  if (needs?.max_miles_between_water) labels.push(`water every ${distance(needs.max_miles_between_water)}`)
  else if (needs?.water_stops) labels.push(`${needs.water_stops} water stops`)
  else if (needs?.water) labels.push('water')
  if (needs?.restroom_within_miles) labels.push(`restroom by ${formatMarker(needs.restroom_within_miles, unit).replace(/\.0$/, '')}`)
  if (needs?.restroom_stops) labels.push(`${needs.restroom_stops} restrooms`)
  else if (needs?.restroom && !needs.restroom_within_miles) labels.push('restroom')
  if (needs?.prefer_shade) labels.push('shade')
  if (needs?.prefer_new) labels.push('somewhere new')
  if (needs?.prefer_lit) labels.push('lit streets')

  const when = describeWhen(parsed)
  if (when) labels.push(when)
  const pace = validPace(parsed.pace_minutes_per_mile)
  if (pace) labels.push(formatPaceIn(pace, unit))
  return labels
}

/** A sentence confirming what was just remembered or forgotten, or '' when nothing was. */
export function describeRemembered(update: PreferenceUpdate | null): string {
  if (!update) return ''
  const parts: string[] = []
  if (update.avoid_roads.length > 0) parts.push(`keep you off ${update.avoid_roads.join(' and ')}`)
  if (update.avoid_surfaces.length > 0) parts.push(`avoid ${words(update.avoid_surfaces)}`)
  if (update.preferred_surfaces.length > 0) parts.push(`prefer ${words(update.preferred_surfaces)}`)
  const remembered = parts.length > 0 ? ` From now on I'll ${parts.join(', ')}.` : ''
  const forgotten = update.forget.length > 0 ? ` I've stopped avoiding ${update.forget.join(' and ')}.` : ''
  return remembered + forgotten
}

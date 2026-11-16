import { sameRoad } from './road-names'
import type { ParsedRouteRequest, PreferenceUpdate, StandingPreferences } from './types'

export const NO_STANDING_PREFERENCES: StandingPreferences = {
  avoid_roads: [],
  avoid_surfaces: [],
  preferred_surfaces: [],
}

export function hasStandingPreferences(prefs: StandingPreferences | null | undefined): boolean {
  return !!prefs && prefs.avoid_roads.length + prefs.avoid_surfaces.length + prefs.preferred_surfaces.length > 0
}

/** "116th St" and "East 116th Street" are the same road; "sidewalks" and "sidewalk" the same surface. */
export function sameItem(a: string, b: string): boolean {
  if (sameRoad(a, b)) return true
  const surface = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '')
  return surface(a).length > 0 && surface(a) === surface(b)
}

function without<T extends string>(items: T[], removed: string[]): T[] {
  return items.filter((item) => !removed.some((r) => sameItem(item, r)))
}

function union<T extends string>(items: T[], added: T[]): T[] {
  return [...items, ...added.filter((a) => !items.some((item) => sameItem(item, a)))]
}

/** Remembered preferences after the runner adds or forgets some. */
export function applyPreferenceUpdate(
  current: StandingPreferences,
  update: PreferenceUpdate | null | undefined
): StandingPreferences {
  if (!update) return current
  const avoidSurfaces = union(without(current.avoid_surfaces, update.forget), update.avoid_surfaces)
  const preferredSurfaces = union(without(current.preferred_surfaces, update.forget), update.preferred_surfaces)
  return {
    avoid_roads: union(without(current.avoid_roads, update.forget), update.avoid_roads),
    // A surface can't be both avoided and preferred; the newest statement wins.
    avoid_surfaces: without(avoidSurfaces, update.preferred_surfaces),
    preferred_surfaces: without(preferredSurfaces, update.avoid_surfaces),
  }
}

/**
 * Route parameters with remembered preferences applied. `removed` lists items the runner
 * forgot or overrode for this run; they're taken out even if carried over from earlier
 * parameters, so a forgotten road doesn't linger through follow-ups.
 */
export function applyStandingPreferences(
  parsed: ParsedRouteRequest,
  prefs: StandingPreferences,
  removed: string[]
): ParsedRouteRequest {
  const active: StandingPreferences = {
    avoid_roads: without(prefs.avoid_roads, removed),
    avoid_surfaces: without(prefs.avoid_surfaces, removed),
    preferred_surfaces: without(prefs.preferred_surfaces, removed),
  }
  const surfaces = parsed.surface_preferences ?? { preferred: [], avoid: [] }
  const avoid = union(without(surfaces.avoid ?? [], removed), active.avoid_surfaces)
  const anySurface = (surfaces.preferred ?? []).includes('any')
  const preferred = anySurface
    ? surfaces.preferred
    : without(union(surfaces.preferred ?? [], active.preferred_surfaces), avoid)
  return {
    ...parsed,
    surface_preferences: { ...surfaces, preferred, avoid },
    constraints: {
      ...parsed.constraints,
      avoid_roads: union(without(parsed.constraints?.avoid_roads ?? [], removed), active.avoid_roads),
    },
  }
}

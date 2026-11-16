import { describe, expect, it } from 'vitest'
import {
  applyPreferenceUpdate,
  applyStandingPreferences,
  hasStandingPreferences,
  NO_STANDING_PREFERENCES,
} from '@/lib/standing-preferences'
import type { ParsedRouteRequest } from '@/lib/types'

const update = (partial: Partial<Parameters<typeof applyPreferenceUpdate>[1] & object>) => ({
  ...NO_STANDING_PREFERENCES,
  forget: [],
  ...partial,
})

function parsed(overrides: Partial<ParsedRouteRequest> = {}): ParsedRouteRequest {
  return {
    start_location: { type: 'current' },
    distance: { target_miles: 5 },
    surface_preferences: { preferred: ['sidewalk', 'greenway', 'trail'], avoid: ['highway'] },
    constraints: {
      include_places: [],
      avoid_places: [],
      avoid_roads: [],
      stay_near: [],
      loop: true,
      out_and_back: false,
      point_to_point: false,
    },
    elevation_preference: null,
    time_of_day: null,
    ...overrides,
  }
}

describe('applyPreferenceUpdate', () => {
  it('adds roads once, however they are spelled', () => {
    let prefs = applyPreferenceUpdate(NO_STANDING_PREFERENCES, update({ avoid_roads: ['116th Street'] }))
    prefs = applyPreferenceUpdate(prefs, update({ avoid_roads: ['E 116th St'] }))
    expect(prefs.avoid_roads).toEqual(['116th Street'])
    expect(hasStandingPreferences(prefs)).toBe(true)
  })

  it('forgets by name', () => {
    const prefs = applyPreferenceUpdate(
      { ...NO_STANDING_PREFERENCES, avoid_roads: ['116th Street', 'Main Street'] },
      update({ forget: ['116th St'] })
    )
    expect(prefs.avoid_roads).toEqual(['Main Street'])
  })

  it('lets the newest statement win when a surface flips between avoided and preferred', () => {
    const avoided = applyPreferenceUpdate(NO_STANDING_PREFERENCES, update({ avoid_surfaces: ['sidewalk'] }))
    const preferred = applyPreferenceUpdate(avoided, update({ preferred_surfaces: ['sidewalk'] }))
    expect(preferred.avoid_surfaces).toEqual([])
    expect(preferred.preferred_surfaces).toEqual(['sidewalk'])
  })
})

describe('applyStandingPreferences', () => {
  const prefs = { avoid_roads: ['116th Street'], avoid_surfaces: ['sidewalk' as const], preferred_surfaces: [] }

  it('adds remembered roads and surfaces to the request', () => {
    const result = applyStandingPreferences(parsed(), prefs, [])
    expect(result.constraints.avoid_roads).toEqual(['116th Street'])
    expect(result.surface_preferences.avoid).toContain('sidewalk')
    expect(result.surface_preferences.preferred).not.toContain('sidewalk')
  })

  it('removes forgotten or overridden items, including ones carried over from earlier parameters', () => {
    const carried = parsed({ constraints: { ...parsed().constraints, avoid_roads: ['116th Street', 'Main St'] } })
    const result = applyStandingPreferences(carried, prefs, ['116th St'])
    expect(result.constraints.avoid_roads).toEqual(['Main St'])
  })

  it("leaves 'any surface' alone", () => {
    const result = applyStandingPreferences(
      parsed({ surface_preferences: { preferred: ['any'], avoid: [] } }),
      { ...NO_STANDING_PREFERENCES, preferred_surfaces: ['trail'] },
      []
    )
    expect(result.surface_preferences.preferred).toEqual(['any'])
  })
})

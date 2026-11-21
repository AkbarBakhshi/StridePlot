import { describe, expect, it } from 'vitest'
import { hasPreferenceUpdate, normalizeParsed } from '@/lib/parser/normalize'
import type { ParsedRouteRequest } from '@/lib/types'

/** What the strict schema returns: every field present, 0 / -1 / '' / "none" for "not given" (P-05). */
function rawParse(overrides: Record<string, unknown> = {}) {
  return {
    start_location: { type: 'current', address: '', place_name: '' },
    distance: { target_miles: 5, min_miles: 0, max_miles: 0 },
    surface_preferences: { preferred: ['greenway'], avoid: [] },
    constraints: {
      include_places: [],
      avoid_places: [],
      avoid_roads: [],
      stay_near: [],
      loop: true,
      out_and_back: false,
      point_to_point: false,
    },
    elevation_preference: 'none',
    time_of_day: 'none',
    runner_needs: {
      minimize_stops: false,
      uninterrupted_miles: 0,
      water: false,
      restroom: true,
      restroom_stops: 2,
      water_stops: 1,
      restroom_within_miles: 3,
      max_miles_between_water: 0,
      prefer_shade: false,
      prefer_new: false,
      prefer_lit: true,
    },
    duration_minutes: 0,
    pace_minutes_per_mile: 0,
    run_day_offset: -1,
    run_hour: -1,
    end_location: '',
    ...overrides,
  } as unknown as Partial<ParsedRouteRequest>
}

describe('normalizeParsed', () => {
  it('turns the schema\'s "not given" values into the nulls and absences the app uses', () => {
    const parsed = rawParse()
    normalizeParsed(parsed)
    expect(parsed.start_location).toEqual({ type: 'current' })
    expect(parsed.distance).toEqual({ target_miles: 5 })
    expect(parsed.elevation_preference).toBeNull()
    expect(parsed.time_of_day).toBeNull()
    expect(parsed.runner_needs).toMatchObject({
      uninterrupted_miles: null,
      restroom_within_miles: 3,
      max_miles_between_water: null,
      prefer_lit: true,
      // A count is kept only above one; one stop is what `restroom` / `water` say.
      restroom_stops: 2,
      water_stops: null,
    })
    expect(parsed.duration_minutes).toBeNull()
    expect(parsed.run_day_offset).toBeNull()
    expect(parsed.run_hour).toBeNull()
    expect(parsed.end_location).toBeNull()
  })

  it('keeps what was given: a one-sided distance, a named start, a day and an hour', () => {
    const parsed = rawParse({
      start_location: { type: 'named_place', address: '', place_name: ' Central Park ' },
      distance: { target_miles: 0, min_miles: 6, max_miles: 0 },
      elevation_preference: 'hilly',
      time_of_day: 'morning',
      run_day_offset: 0,
      run_hour: 6,
      end_location: '""',
    })
    normalizeParsed(parsed)
    expect(parsed.start_location).toEqual({ type: 'named_place', place_name: 'Central Park' })
    expect(parsed.distance).toEqual({ min_miles: 6 })
    expect(parsed.elevation_preference).toBe('hilly')
    expect(parsed.time_of_day).toBe('morning')
    expect(parsed.run_day_offset).toBe(0)
    expect(parsed.run_hour).toBe(6)
    expect(parsed.end_location).toBeNull()
  })

  it('treats empty remember lists as nothing to remember', () => {
    const empty = { avoid_roads: [], avoid_surfaces: [], preferred_surfaces: [], forget: [] }
    expect(hasPreferenceUpdate(empty)).toBe(false)
    expect(hasPreferenceUpdate({ ...empty, forget: ['116th Street'] })).toBe(true)
  })
})

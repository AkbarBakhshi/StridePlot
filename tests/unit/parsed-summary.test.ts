import { describe, expect, it } from 'vitest'
import { describeParsed, describeRemembered } from '@/lib/parsed-summary'
import { milesInMinutes, formatPace, validPace } from '@/lib/pace'
import { pickRunHour, type Forecast } from '@/lib/weather'
import type { ParsedRouteRequest } from '@/lib/types'

const parsed = (over: Partial<ParsedRouteRequest> = {}): ParsedRouteRequest => ({
  start_location: { type: 'current' },
  distance: { target_miles: 5 },
  surface_preferences: { preferred: ['sidewalk', 'greenway', 'trail'], avoid: ['highway', 'primary_road'] },
  constraints: { include_places: [], avoid_places: [], avoid_roads: [], stay_near: [], loop: true, out_and_back: false, point_to_point: false },
  elevation_preference: null,
  time_of_day: null,
  ...over,
})

describe('what was understood', () => {
  it('is just distance and shape for a plain request', () => {
    expect(describeParsed(parsed())).toEqual(['5 mi', 'loop'])
    expect(describeParsed(parsed({ distance: {} }))).toEqual(['5 mi (assumed)', 'loop'])
  })

  it('shows what would otherwise be a silent misreading', () => {
    expect(
      describeParsed(
        parsed({
          distance: { target_miles: 4.2 },
          duration_minutes: 45,
          end_location: 'Central Park',
          surface_preferences: { preferred: ['trail'], avoid: ['highway', 'primary_road', 'sidewalk'] },
          constraints: { ...parsed().constraints, avoid_roads: ['CR 250'], stay_near: ['White River'] },
          runner_needs: { minimize_stops: true, uninterrupted_miles: null, water: false, restroom: true, restroom_within_miles: 4, max_miles_between_water: null, prefer_shade: false, prefer_new: false },
          run_day_offset: 1,
          run_hour: 6,
          pace_minutes_per_mile: 9.5,
        })
      )
    ).toEqual(['45 min ≈ 4.2 mi', 'to Central Park', 'prefer trails', 'no sidewalks', 'near White River', 'avoid CR 250', 'few stops', 'restroom by mile 4', 'tomorrow 6 AM', '9:30/mi'])
  })

  it('confirms remembered preferences', () => {
    expect(describeRemembered(null)).toBe('')
    expect(describeRemembered({ avoid_roads: ['116th Street'], avoid_surfaces: [], preferred_surfaces: [], forget: [] })).toBe(
      " From now on I'll keep you off 116th Street."
    )
  })
})

describe('pace', () => {
  it('turns minutes into miles and formats paces', () => {
    expect(milesInMinutes(45, 9)).toBe(5)
    expect(formatPace(9.5)).toBe('9:30')
    expect(validPace(2)).toBeNull()
    expect(validPace(8.85)).toBe(8.85)
  })
})

describe('forecast hour of the run', () => {
  const hours = (date: string) => Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, '0')}:00`)
  const time = [...hours('2026-11-14'), ...hours('2026-11-15')]
  const zeros = time.map(() => 0)
  const forecast: Forecast = {
    current: { time: '2026-11-14T12:30' },
    hourly: { time, temperature_2m: zeros, apparent_temperature: zeros, precipitation_probability: zeros, wind_speed_10m: zeros, wind_direction_10m: zeros, wind_gusts_10m: zeros },
    daily: { time: ['2026-11-14', '2026-11-15'], sunrise: ['2026-11-14T07:26', '2026-11-15T07:27'], sunset: ['2026-11-14T17:28', '2026-11-15T17:27'] },
  }

  it('uses the day and hour given, and knows when that is before sunrise', () => {
    expect(pickRunHour(forecast, 'morning', { day_offset: 1, hour: 6 })).toMatchObject({ time: '2026-11-15T06:00', day_offset: 1, dark: true })
    expect(pickRunHour(forecast, 'afternoon')).toMatchObject({ time: '2026-11-14T15:00', day_offset: 0, dark: false })
  })

  it('moves a time already gone today to its next occurrence', () => {
    expect(pickRunHour(forecast, null, { day_offset: 0, hour: 6 })).toMatchObject({ time: '2026-11-15T06:00', day_offset: 1 })
    expect(pickRunHour(forecast, null)).toMatchObject({ time: '2026-11-14T12:00' })
  })
})

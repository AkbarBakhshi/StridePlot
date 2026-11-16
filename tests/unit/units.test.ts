import { describe, expect, it } from 'vitest'
import { distanceProblem, planDistance } from '@/lib/distance-plan'
import { describeParsed } from '@/lib/parsed-summary'
import { describeStops } from '@/lib/route-stops'
import { assessRunnerNeeds, NO_RUNNER_NEEDS } from '@/lib/orchestrator/runner-needs'
import {
  formatClimb,
  formatDistance,
  formatMarker,
  formatPaceIn,
  fromUnit,
  inUnit,
  paceFromUnit,
} from '@/lib/units'
import type { ParsedRouteRequest } from '@/lib/types'
import { CARMEL, routeFrom, walk } from './helpers'

describe('units (F-09)', () => {
  it('formats distances, climbs, markers and paces in miles or kilometres', () => {
    expect(formatDistance(5, 'mi')).toBe('5.0 mi')
    expect(formatDistance(6.2137, 'km')).toBe('10.0 km')
    expect(formatDistance(6.2137, 'km', { trim: true })).toBe('10 km')
    expect(formatClimb(328, 'mi')).toBe('328 ft')
    expect(formatClimb(328, 'km')).toBe('100 m')
    expect(formatMarker(2, 'mi')).toBe('mile 2.0')
    expect(formatMarker(2, 'km')).toBe('km 3.2')
    expect(formatPaceIn(9.5, 'mi')).toBe('9:30/mi')
    expect(formatPaceIn(9.656, 'km')).toBe('6:00/km')
  })

  it("round-trips values through the runner's unit", () => {
    expect(fromUnit(inUnit(3.1, 'km'), 'km')).toBeCloseTo(3.1)
    expect(paceFromUnit(6, 'km')).toBeCloseTo(9.656, 2)
  })

  it("labels the requested distance in the runner's unit", () => {
    expect(planDistance({ target_miles: 6.2137 }, 'km').label).toBe('10 km')
    expect(planDistance({ min_miles: 3, max_miles: 5 }, 'km').label).toBe('4.8–8 km')
    expect(planDistance({ max_miles: 3 }).label).toBe('under 3 mi')
    expect(distanceProblem(planDistance({ target_miles: 60 }, 'km'), 'km')).toMatch(/up to 80 km, and 96\.6 km is beyond/)
  })

  it('writes route notes and chips in kilometres for a runner who uses them', () => {
    const parsed = {
      distance: { target_miles: 6.2137 },
      constraints: { include_places: [], avoid_places: [], avoid_roads: [], stay_near: [], loop: true, out_and_back: false, point_to_point: false },
      runner_needs: { ...NO_RUNNER_NEEDS, restroom: true, restroom_within_miles: 1.8642, prefer_lit: true },
      pace_minutes_per_mile: 9.656,
    } as unknown as ParsedRouteRequest
    expect(describeParsed(parsed, 'km')).toEqual(['10 km', 'loop', 'restroom by km 3', 'lit streets', '6:00/km'])

    expect(describeStops({ traffic_signals: 1, crossings: 2, railway_crossings: 0, longest_uninterrupted_miles: 1 }, 'km')).toBe(
      '1 traffic light, 2 road crossings; longest stop-free stretch 1.6 km'
    )

    const route = routeFrom(walk(CARMEL, 0, 6))
    const { warnings } = assessRunnerNeeds(route, {
      needs: { ...NO_RUNNER_NEEDS, restroom: true },
      amenities: { water: 1, restroom: 1 },
      closest_restroom_miles: 2,
      shade: null,
      has_run_history: false,
      units: 'km',
    })
    expect(warnings).toContain('No restroom along this route — the closest is 3.2 km away by path')
  })
})

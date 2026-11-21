import { describe, expect, it } from 'vitest'
import {
  assessRunnerNeeds,
  leadCaveats,
  NO_RUNNER_NEEDS,
  readRunnerNeeds,
  type NeedsContext,
} from '@/lib/orchestrator/runner-needs'
import type { RoutePoi, RunnerNeeds } from '@/lib/types'
import { CARMEL, routeFrom, walk } from './helpers'

const route = (pois: RoutePoi[] = []) => routeFrom(walk(CARMEL, 0, 6), pois)
const water = (mile: number): RoutePoi => ({ type: 'water', mile, lat: 0, lng: 0 })
const ctx = (needs: Partial<RunnerNeeds>, extra: Partial<NeedsContext> = {}): NeedsContext => ({
  needs: { ...NO_RUNNER_NEEDS, ...needs },
  amenities: { water: 5, restroom: 5 },
  shade: null,
  has_run_history: false,
  ...extra,
})
const none = { shade_share: null, familiar_share: null }

describe('assessRunnerNeeds', () => {
  it('derives implied needs from the parsed request', () => {
    expect(readRunnerNeeds({ runner_needs: { uninterrupted_miles: 1 } }).minimize_stops).toBe(true)
    expect(readRunnerNeeds({ runner_needs: { max_miles_between_water: 3 } }).water).toBe(true)
  })

  it('reports a route with fewer restroom stops than asked for, and ranks it below one with enough', () => {
    const restroom = (mile: number): RoutePoi => ({ type: 'restroom', mile, lat: 0, lng: 0 })
    const needs = readRunnerNeeds({ runner_needs: { restroom_stops: 2 } })
    expect(needs.restroom).toBe(true)
    const one = assessRunnerNeeds(route([restroom(4.7)]), ctx(needs), none)
    const two = assessRunnerNeeds(route([restroom(2), restroom(5)]), ctx(needs), none)
    expect(one.warnings).toContain('Only 1 restroom stop along this route (you wanted 2)')
    expect(leadCaveats([], one.warnings)).toContain('Only 1 restroom stop along this route (you wanted 2)')
    expect(two.warnings).toEqual([])
    expect(one.penalty).toBeGreaterThan(two.penalty)
  })

  it('heavily penalises a route with no water when water was asked for', () => {
    const missed = assessRunnerNeeds(route(), ctx({ water: true }), none)
    const met = assessRunnerNeeds(route([water(3)]), ctx({ water: true }), none)
    expect(missed.penalty).toBeGreaterThanOrEqual(10)
    expect(missed.warnings).toContain('No water fountain along this route')
    expect(met.penalty).toBeLessThan(1)
  })

  it('prefers water spread through the run', () => {
    const early = assessRunnerNeeds(route([water(5.8)]), ctx({ water: true }), none)
    const spread = assessRunnerNeeds(route([water(2), water(4)]), ctx({ water: true }), none)
    expect(spread.penalty).toBeLessThan(early.penalty)
    const strict = assessRunnerNeeds(
      route([water(5.2)]),
      ctx(readRunnerNeeds({ runner_needs: { max_miles_between_water: 2 } })),
      none
    )
    expect(strict.warnings.join()).toContain('you wanted water every 2 mi')
  })

  it("doesn't count a restroom at the start or finish as a stop on the way", () => {
    const restroom = (mile: number): RoutePoi => ({ type: 'restroom', mile, lat: 0, lng: 0 })
    // A 13 mi loop from a pin by a park's toilets: it passes them at mile 0 and again at the end.
    const loop = routeFrom(walk(CARMEL, 0, 13), [restroom(0), restroom(12.8)])
    const needs = readRunnerNeeds({ runner_needs: { restroom_stops: 2 } })
    const atEnds = assessRunnerNeeds(loop, ctx(needs), none)
    expect(atEnds.penalty).toBeGreaterThanOrEqual(10)
    expect(atEnds.warnings.join()).toMatch(/The only restroom on this route is at the start or finish/)
    const onTheWay = assessRunnerNeeds(routeFrom(walk(CARMEL, 0, 13), [restroom(0), restroom(4), restroom(9)]), ctx(needs), none)
    expect(onTheWay.warnings).toEqual([])
    // One wanted early may be early, just not at the start itself.
    const early = readRunnerNeeds({ runner_needs: { restroom_within_miles: 2 } })
    expect(assessRunnerNeeds(routeFrom(walk(CARMEL, 0, 13), [restroom(1)]), ctx(early), none).warnings).toEqual([])
  })

  it('wants a restroom early when asked, and says when none is reachable that early', () => {
    const restroom = (mile: number): RoutePoi => ({ type: 'restroom', mile, lat: 0, lng: 0 })
    const needs = readRunnerNeeds({ runner_needs: { restroom_within_miles: 3 } })
    expect(needs.restroom).toBe(true)
    const early = assessRunnerNeeds(route([restroom(2.5)]), ctx(needs), none)
    const late = assessRunnerNeeds(route([restroom(4)]), ctx(needs), none)
    expect(early).toEqual({ penalty: 0, warnings: [] })
    expect(late.penalty).toBeGreaterThan(early.penalty)
    expect(late.warnings.join()).toContain('you wanted one in the first 3 mi')
    const tooFar = assessRunnerNeeds(route([restroom(4)]), ctx(needs, { closest_restroom_miles: 4 }), none)
    expect(tooFar.warnings.join()).toContain('No restroom in the first 3 mi')
    expect(tooFar.warnings.join()).toContain('4.0 mi away by path')
    expect(
      leadCaveats(
        ['Route doubles back on itself for ~33% of its path mid-run'],
        ['No restroom in the first 3 mi', '8.8 mi — longer than the 8 mi you asked for, to take in the stop you wanted']
      )
    ).toEqual([
      'No restroom in the first 3 mi',
      '8.8 mi — longer than the 8 mi you asked for, to take in the stop you wanted',
      'Route doubles back on itself for ~33% of its path mid-run',
    ])
  })

  it("warns without penalising when nothing is mapped nearby or the data isn't available", () => {
    expect(assessRunnerNeeds(route(), ctx({ water: true }, { amenities: { water: 0, restroom: 0 } }), none)).toEqual({
      penalty: 0,
      warnings: ['No public water fountains are mapped near here'],
    })
    expect(assessRunnerNeeds(route(), ctx({ restroom: true }, { amenities: null }), none).penalty).toBe(0)
  })

  it('scores shade only when it matters', () => {
    const shady = ctx({ prefer_shade: true }, { shade: { available: true, weight: 2 } })
    expect(assessRunnerNeeds(route(), shady, { shade_share: 0.1, familiar_share: null }).warnings.join()).toContain(
      'Little mapped shade'
    )
    expect(assessRunnerNeeds(route(), shady, { shade_share: 0.8, familiar_share: null }).penalty).toBeCloseTo(0.4)
  })

  it('asks for run history before judging "somewhere new", then prefers unfamiliar routes', () => {
    expect(assessRunnerNeeds(route(), ctx({ prefer_new: true }), none).warnings.join()).toContain('import your runs')
    const withHistory = ctx({ prefer_new: true }, { has_run_history: true })
    const familiar = assessRunnerNeeds(route(), withHistory, { shade_share: null, familiar_share: 0.9 })
    const fresh = assessRunnerNeeds(route(), withHistory, { shade_share: null, familiar_share: 0.1 })
    expect(familiar.warnings.join()).toContain("Mostly on paths you've run before")
    expect(fresh.penalty).toBeLessThan(familiar.penalty)
  })

  it('ranks lit routes ahead when lit streets were asked for, and says when a route is mostly unlit', () => {
    const lighting = ctx({ prefer_lit: true }, { lighting: { available: true } })
    const dim = assessRunnerNeeds(route(), lighting, { ...none, lit_share: 0.1 })
    const bright = assessRunnerNeeds(route(), lighting, { ...none, lit_share: 0.8 })
    expect(dim.penalty).toBeGreaterThan(bright.penalty)
    expect(dim.warnings.join()).toContain('Only ~10% of this route is on streets mapped as lit')
    expect(bright.warnings).toEqual([])
    const noData = assessRunnerNeeds(route(), ctx({ prefer_lit: true }, { lighting: { available: false } }), none)
    expect(noData.warnings.join()).toContain("Street-lighting data isn't available")
  })
})


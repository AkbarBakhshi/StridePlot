import { describe, expect, it } from 'vitest'
import { distanceError, distanceProblem, milesOutsideWindow, planDistance, spreadTargets } from '@/lib/distance-plan'

describe('distance plan', () => {
  it('fits a single distance to itself with a small window', () => {
    const plan = planDistance({ target_miles: 5 })
    expect(plan).toMatchObject({ targetMiles: 5, minMiles: 4.75, maxMiles: 5.25, isRange: false, assumed: false, label: '5 mi' })
    expect(distanceError(plan, 5.2)).toBeCloseTo(0.2)
    expect(milesOutsideWindow(plan, 5.2)).toBe(0)
    expect(milesOutsideWindow(plan, 5.5)).toBeCloseTo(0.25)
  })

  it('honours "under 3 miles" instead of falling back to the default', () => {
    const plan = planDistance({ max_miles: 3 })
    expect(plan.targetMiles).toBeLessThan(3)
    expect(plan.targetMiles).toBeGreaterThan(2)
    expect(plan.label).toBe('under 3 mi')
    expect(milesOutsideWindow(plan, 2.4)).toBe(0)
    expect(milesOutsideWindow(plan, 3.4)).toBeGreaterThan(0.3)
  })

  it('honours "at least 6 miles"', () => {
    const plan = planDistance({ min_miles: 6 })
    expect(plan.targetMiles).toBeGreaterThan(6)
    expect(plan.label).toBe('at least 6 mi')
    expect(milesOutsideWindow(plan, 5.5)).toBeGreaterThan(0.4)
    expect(milesOutsideWindow(plan, 7)).toBe(0)
  })

  it('accepts anything inside a range and spreads candidates across it', () => {
    const plan = planDistance({ min_miles: 4, max_miles: 8 })
    expect(plan).toMatchObject({ targetMiles: 6, isRange: true, label: '4–8 mi' })
    expect(distanceError(plan, 4.5)).toBe(0)
    expect(distanceError(plan, 7.6)).toBe(0)
    expect(milesOutsideWindow(plan, 9)).toBeGreaterThan(0.9)
    const targets = spreadTargets(plan, 4, 0.3)
    expect(targets[0]).toBeLessThan(5)
    expect(targets[3]).toBeGreaterThan(7)
    expect(spreadTargets(planDistance({ target_miles: 5 }), 3, 0.25)).toEqual([5, 5, 5])
  })

  it('assumes a default when no distance was given, and says so', () => {
    expect(planDistance(undefined)).toMatchObject({ targetMiles: 5, assumed: true })
    expect(planDistance({})).toMatchObject({ targetMiles: 5, assumed: true })
    expect(planDistance({ target_miles: 0 })).toMatchObject({ targetMiles: 5, assumed: true })
  })

  it('refuses distances it cannot plan', () => {
    expect(distanceProblem(planDistance({ target_miles: 5 }))).toBeNull()
    expect(distanceProblem(planDistance({ target_miles: 0.1 }))).toContain('quarter mile')
    expect(distanceProblem(planDistance({ target_miles: 60 }))).toContain('up to 50 miles')
  })
})

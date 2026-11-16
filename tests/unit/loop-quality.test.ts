import { describe, expect, it } from 'vitest'
import { pointAtDistance } from '@/lib/orchestrator/geo-utils'
import { analyzeOverlap, measureBacktrackRatio, sharedRetracing } from '@/lib/scoring/loop-quality'
import { scoreRoute } from '@/lib/scoring/score-route'
import { CARMEL, path, routeFrom } from './helpers'

describe('loop quality', () => {
  it('scores a clean square loop as no overlap', () => {
    const square = routeFrom(path(CARMEL, [[0, 1], [90, 1], [180, 1], [270, 1]]))
    expect(analyzeOverlap(square).total_ratio).toBe(0)
    expect(measureBacktrackRatio(square)).toBe(0)
  })

  it('scores a pure out-and-back as fully retraced', () => {
    const outAndBack = routeFrom(path(CARMEL, [[0, 2], [180, 2]]))
    expect(analyzeOverlap(outAndBack).total_ratio).toBeGreaterThan(0.9)
    const failure = scoreRoute(outAndBack, { expect_loop: true }).failures.join()
    expect(failure).toContain('same roads both ways')
    expect(failure).not.toMatch(/~3\d% of its path mid-run/)
  })

  it('treats a shared start/end stem as a cheap stem, not mid-run doubling back', () => {
    const lollipop = routeFrom(path(CARMEL, [[0, 0.3], [0, 1], [90, 1], [180, 1], [270, 1], [180, 0.3]]))
    const overlap = analyzeOverlap(lollipop)
    expect(overlap.stem_ratio).toBeGreaterThan(0.05)
    expect(overlap.mid_ratio).toBe(0)
  })

  it('counts a spur mid-run as doubling back, unless it reaches a stop the runner asked for', () => {
    const withSpur = routeFrom(path(CARMEL, [[0, 1], [90, 1], [0, 0.3], [180, 0.3], [180, 1], [270, 1]]))
    const plain = analyzeOverlap(withSpur)
    expect(plain.mid_ratio).toBeGreaterThan(0.05)

    const [lat, lng] = pointAtDistance(CARMEL[0], CARMEL[1], 45, Math.SQRT2 * 1)
    const fountain = pointAtDistance(lat, lng, 0, 0.3)
    const toStop = analyzeOverlap(withSpur, [{ lat: fountain[0], lng: fountain[1] }])
    expect(toStop.detour_ratio).toBeGreaterThan(0.05)
    expect(toStop.mid_ratio).toBeLessThan(plain.mid_ratio)
    expect(measureBacktrackRatio(withSpur, [{ lat: fountain[0], lng: fountain[1] }])).toBeLessThan(
      measureBacktrackRatio(withSpur)
    )
  })
})

describe('loop quality across a road', () => {
  /** Out along one side of a road and back along the other, `metersApart` away. */
  const bothSides = (metersApart: number) => {
    const out = path(CARMEL, [[90, 1.5]])
    const far = pointAtDistance(out[out.length - 1][0], out[out.length - 1][1], 0, metersApart / 1609.344)
    const back = path([far[0], far[1]], [[270, 1.5]])
    return routeFrom([...out, ...back, CARMEL])
  }

  it('counts the far sidewalk of the same road as running it both ways', () => {
    const overlap = analyzeOverlap(bothSides(30))
    expect(overlap.total_ratio).toBeGreaterThan(0.85)
    expect(scoreRoute(bothSides(30), { expect_loop: true }).failures.join()).toContain('same roads both ways')
  })

  it('leaves a loop on parallel streets a block apart alone', () => {
    expect(analyzeOverlap(bothSides(120)).total_ratio).toBe(0)
  })

  it('does not count crossing its own path', () => {
    // A figure of eight crosses itself once at right angles.
    const figureEight = routeFrom(
      path(CARMEL, [[0, 0.5], [90, 0.5], [180, 1], [90, 0.5], [0, 0.5], [270, 1.5], [180, 0.5], [90, 0.5]])
    )
    expect(analyzeOverlap(figureEight).mid_ratio).toBeLessThan(0.02)
  })
})

describe('retracing shared between loops (R-22)', () => {
  // Two loops that run the same spur north from the north-east corner, and one with its spur west.
  const spurNorth = analyzeOverlap(routeFrom(path(CARMEL, [[0, 1], [90, 1], [0, 0.3], [180, 0.3], [180, 1], [270, 1]])))
  const widerSpurNorth = analyzeOverlap(
    routeFrom(path(CARMEL, [[0, 1], [90, 1], [0, 0.3], [180, 0.3], [90, 0.5], [180, 1], [270, 1.5]]))
  )
  const spurWest = analyzeOverlap(routeFrom(path(CARMEL, [[0, 1], [270, 0.3], [90, 0.3], [90, 1], [180, 1], [270, 1]])))

  it('records where a loop doubles back', () => {
    expect(spurNorth.mid_points.length).toBeGreaterThan(3)
    expect(analyzeOverlap(routeFrom(path(CARMEL, [[0, 1], [90, 1], [180, 1], [270, 1]]))).mid_points).toEqual([])
  })

  it('finds the same stretch retraced by two loops, and not by a loop that retraces elsewhere', () => {
    expect(sharedRetracing(spurNorth, widerSpurNorth)).toBeGreaterThan(0.8)
    expect(sharedRetracing(spurNorth, spurWest)).toBe(0)
  })
})


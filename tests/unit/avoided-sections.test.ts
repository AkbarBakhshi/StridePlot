import { describe, expect, it } from 'vitest'
import { milesAlongLines, milesOnSections } from '@/lib/scoring/avoided-sections'
import { CARMEL, path, toLngLat, walk } from './helpers'

describe('avoided sections', () => {
  const road = walk(CARMEL, 90, 1) // 1 mi east

  it('measures how far a route runs along a marked section', () => {
    const route = path(CARMEL, [[90, 1], [0, 0.5]])
    const [used] = milesOnSections(route, [{ id: 'a', name: 'Main St', line: toLngLat(road) }])
    expect(used.name).toBe('Main St')
    expect(used.miles).toBeCloseTo(1, 1)
  })

  it('ignores routes that only cross the section', () => {
    const crossing = walk([CARMEL[0] - 0.005, CARMEL[1] + 0.005], 0, 0.7)
    const [used] = milesOnSections(crossing, [{ id: 'a', name: 'Main St', line: toLngLat(road) }])
    expect(used?.miles ?? 0).toBeLessThan(0.05)
    expect(milesAlongLines(crossing, [toLngLat(road)], 25)).toBeLessThan(0.05)
  })

  it('counts a sidepath next to the road once, even when the road is split into many ways', () => {
    const sidepath = walk([CARMEL[0] + 0.00015, CARMEL[1]], 90, 1) // ~17 m north of the centerline
    const ways = [toLngLat(road.slice(0, 11)), toLngLat(road.slice(10))]
    expect(milesAlongLines(sidepath, ways, 25)).toBeCloseTo(1, 1)
    expect(milesAlongLines(sidepath, ways, 10)).toBe(0)
  })
})

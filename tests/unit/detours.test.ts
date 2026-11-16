import { describe, expect, it } from 'vitest'
import { detourMiles, findPointlessDetours } from '@/lib/scoring/detours'
import type { RouteResult, RouteSegment } from '@/lib/routing/route-result'
import type { SurfaceType } from '@/lib/types'
import { CARMEL, lengthMiles, path, routeFrom, type LatLng } from './helpers'

/** A route of consecutive stretches, each with its own surface. */
function route(stretches: Array<[SurfaceType, Array<[number, number]>]>): RouteResult {
  const segments: RouteSegment[] = []
  let from: LatLng = CARMEL
  for (const [surface, legs] of stretches) {
    const coordinates = path(from, legs)
    from = coordinates[coordinates.length - 1]
    segments.push({
      name: surface,
      coordinates,
      distance: lengthMiles(coordinates),
      time_seconds: 0,
      rough_surface: false,
      instruction: '',
      surface_type: surface,
    })
  }
  return { ...routeFrom(segments.flatMap((s) => s.coordinates)), segments }
}

describe('pointless detours', () => {
  it('finds a trip down one side street and back up the next', () => {
    const detours = findPointlessDetours(
      route([
        ['primary_road', [[90, 1]]],
        ['residential', [[180, 0.15], [90, 0.08], [0, 0.15]]],
        ['primary_road', [[90, 1]]],
      ])
    )
    expect(detours).toHaveLength(1)
    expect(detours[0].off_main_road).toBe(true)
    expect(detours[0].extra_miles).toBeCloseTo(0.3, 1)
    expect(detourMiles(detours)).toBeCloseTo(0.3, 1)
  })

  it('finds a driveway stub the route goes into and straight back out of', () => {
    const detours = findPointlessDetours(
      route([
        ['residential', [[90, 1]]],
        ['residential', [[180, 0.03], [0, 0.03]]],
        ['residential', [[90, 1]]],
      ])
    )
    expect(detours).toHaveLength(1)
    expect(detours[0].off_main_road).toBe(false)
  })

  it('leaves corners, whole loops and parallel streets alone', () => {
    expect(findPointlessDetours(route([['residential', [[0, 1], [90, 1], [180, 1], [270, 1]]]]))).toEqual([])
    // Half a mile down a quiet street instead of the main road is a choice, not a detour.
    expect(
      findPointlessDetours(
        route([
          ['primary_road', [[90, 1]]],
          ['residential', [[180, 0.1], [90, 0.5], [0, 0.1]]],
          ['primary_road', [[90, 1]]],
        ])
      )
    ).toEqual([])
  })

  it('does not call a meandering greenway or a visit to a requested point a detour', () => {
    const meander: Array<[number, number]> = [[180, 0.15], [90, 0.08], [0, 0.15]]
    expect(findPointlessDetours(route([['greenway', [[90, 1]]], ['greenway', meander], ['greenway', [[90, 1]]]]))).toEqual([])

    const withStop = route([['residential', [[90, 1]]], ['residential', [[180, 0.1], [0, 0.1]]], ['residential', [[90, 1]]]])
    const tip = path(path(CARMEL, [[90, 1]]).slice(-1)[0], [[180, 0.1]]).slice(-1)[0]
    expect(findPointlessDetours(withStop)).toHaveLength(1)
    expect(findPointlessDetours(withStop, [tip])).toEqual([])
  })
})

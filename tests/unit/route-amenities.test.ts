import { describe, expect, it } from 'vitest'
import type { Amenity } from '@/lib/geocoding/amenities'
import { haversineDistance, pointAtDistance } from '@/lib/orchestrator/geo-utils'
import { closestOnRoute, countStops, describeAmenities, nearbyStops, locateAmenities, longestDryStretch, planAmenityLoop } from '@/lib/route-amenities'
import { CARMEL, lengthMiles, path, walk } from './helpers'

const at = (type: Amenity['type'], [lat, lng]: [number, number], eastMeters = 0): Amenity => ({
  type,
  lat,
  lng: lng + eastMeters / (111_320 * Math.cos((lat * Math.PI) / 180)),
})

describe('locateAmenities', () => {
  const route = walk(CARMEL, 0, 2, 40)
  const total = lengthMiles(route)
  const mileOne = pointAtDistance(CARMEL[0], CARMEL[1], 0, 1) as [number, number]

  it('finds a fountain beside the path at the right mile', () => {
    const [found] = locateAmenities(route, total, [at('water', mileOne, 30)])
    expect(found.type).toBe('water')
    expect(found.mile).toBeCloseTo(1, 1)
  })

  it('ignores fountains a block away', () => {
    expect(locateAmenities(route, total, [at('water', mileOne, 200)])).toEqual([])
  })

  it('counts both passes on an out-and-back, but merges fountains a few metres apart', () => {
    const outAndBack = path(CARMEL, [[0, 2], [180, 2]])
    const passes = locateAmenities(outAndBack, lengthMiles(outAndBack), [at('water', mileOne, 10), at('water', mileOne, 20)])
    expect(passes.map((p) => Math.round(p.mile))).toEqual([1, 3])
  })
})

describe('water spacing', () => {
  it('measures the longest dry stretch including start and finish', () => {
    const pois = [{ type: 'water' as const, mile: 2, lat: 0, lng: 0 }, { type: 'water' as const, mile: 3, lat: 0, lng: 0 }]
    expect(longestDryStretch(pois, 6)).toBe(3)
    expect(longestDryStretch([], 6)).toBe(6)
    expect(describeAmenities(pois)).toEqual(['Water at mi 2.0, 3.0'])
  })
})

describe('nearbyStops', () => {
  const route = walk(CARMEL, 0, 2, 40)
  const total = lengthMiles(route)
  const mileOne = pointAtDistance(CARMEL[0], CARMEL[1], 0, 1) as [number, number]

  it('offers stops off the route, nearest first, one per site, but not ones it passes or far away', () => {
    const offered = nearbyStops(route, total, [
      at('restroom', mileOne, 150),
      at('restroom', mileOne, 180), // same park, another mapped toilet
      at('water', mileOne, 400),
      at('water', mileOne, 30), // on the route
      at('restroom', mileOne, 2000), // too far
    ])
    expect(offered.map((s) => [s.type, Math.round(s.off_route_m / 10) * 10])).toEqual([
      ['restroom', 150],
      ['water', 400],
    ])
    expect(offered[0].mile).toBeCloseTo(1, 1)
  })

  it('finds where a point is closest to the route', () => {
    const closest = closestOnRoute(route, total, { lat: mileOne[0], lng: mileOne[1] + 0.001 })
    expect(closest.mile).toBeCloseTo(1, 1)
    expect(closest.off_route_m).toBeGreaterThan(80)
    expect(closest.off_route_m).toBeLessThan(90)
  })
})

describe('countStops', () => {
  const restroom = (mile: number) => ({ type: 'restroom' as const, mile, lat: 0, lng: 0 })

  it('counts passes a mile or more apart, including the same restroom passed twice', () => {
    expect(countStops([restroom(2), restroom(10)], 'restroom')).toBe(2)
    expect(countStops([restroom(4.3), restroom(4.7)], 'restroom')).toBe(1)
    expect(countStops([restroom(1), restroom(1.6), restroom(2.2)], 'restroom')).toBe(2)
    expect(countStops([restroom(1)], 'water')).toBe(0)
  })

  it('leaves out stops at the start and in the last stretch when given the length', () => {
    // 13 mi: the first 2.6 mi and the last 1.3 mi don't count.
    expect(countStops([restroom(0), restroom(12.8)], 'restroom', 13)).toBe(0)
    expect(countStops([restroom(0), restroom(3), restroom(9), restroom(12.8)], 'restroom', 13)).toBe(2)
    expect(countStops([restroom(1)], 'restroom', 5)).toBe(1)
    expect(countStops([restroom(0.1), restroom(1)], 'restroom', 13, { early: true })).toBe(1)
  })
})

describe('planAmenityLoop', () => {
  const start = { lat: CARMEL[0], lng: CARMEL[1] }

  it('visits as many restrooms as were asked for, even past the nearest few targets', () => {
    // Three restrooms all on the same side: the targets' own snapping would take only one or two.
    const restrooms = [30, 50, 70].map((deg) => at('restroom', pointAtDistance(start.lat, start.lng, deg, 0.8) as [number, number]))
    const fountain = at('water', pointAtDistance(start.lat, start.lng, 300, 0.6) as [number, number])
    const points = planAmenityLoop({
      start,
      amenities: [...restrooms, fountain],
      loopMiles: 5,
      rotationDeg: 0,
      waterStops: 0,
      needWater: true,
      needRestroom: true,
      restroomCount: 2,
    })
    const visited = restrooms.filter((r) => points.some(([lat, lng]) => lat === r.lat && lng === r.lng))
    expect(visited.length).toBeGreaterThanOrEqual(2)
    expect(points).toContainEqual([fountain.lat, fountain.lng])
  })

  it('starts and ends at the start and routes through a required restroom in reach', () => {
    const restroom = at('restroom', pointAtDistance(start.lat, start.lng, 45, 0.6) as [number, number])
    const points = planAmenityLoop({
      start,
      amenities: [restroom],
      loopMiles: 4,
      rotationDeg: 0,
      waterStops: 0,
      needWater: false,
      needRestroom: true,
    })
    expect(points[0]).toEqual([start.lat, start.lng])
    expect(points[points.length - 1]).toEqual([start.lat, start.lng])
    expect(points).toContainEqual([restroom.lat, restroom.lng])
  })

  it("doesn't drag the loop to amenities far out of reach", () => {
    const farAway = at('water', pointAtDistance(start.lat, start.lng, 90, 10) as [number, number])
    const points = planAmenityLoop({
      start,
      amenities: [farAway],
      loopMiles: 3,
      rotationDeg: 0,
      waterStops: 0,
      needWater: true,
      needRestroom: false,
    })
    for (const [lat, lng] of points) expect(haversineDistance(start.lat, start.lng, lat, lng)).toBeLessThan(2)
  })
})

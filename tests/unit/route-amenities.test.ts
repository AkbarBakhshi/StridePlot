import { describe, expect, it } from 'vitest'
import type { Amenity } from '@/lib/geocoding/amenities'
import { haversineDistance, pointAtDistance } from '@/lib/orchestrator/geo-utils'
import { describeAmenities, locateAmenities, longestDryStretch, planAmenityLoop } from '@/lib/route-amenities'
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

describe('planAmenityLoop', () => {
  const start = { lat: CARMEL[0], lng: CARMEL[1] }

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

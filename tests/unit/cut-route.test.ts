import { describe, expect, it } from 'vitest'
import { cutRoute, splitRoute } from '@/lib/routing/cut-route'
import type { GraphHopperRoute } from '@/lib/routing/graphhopper-client'
import { findPointlessDetours, routePoints } from '@/lib/scoring/detours'
import { CARMEL, lengthMiles, path, type LatLng } from './helpers'

/** East a mile, a 0.2 mi spur south and back, then east another mile; one segment per stretch. */
function routeWithSpur(): GraphHopperRoute {
  const legs: Array<Array<[number, number]>> = [[[90, 1]], [[180, 0.2]], [[0, 0.2]], [[90, 1]]]
  const segments: GraphHopperRoute['segments'] = []
  let from: LatLng = CARMEL
  for (const leg of legs) {
    const coordinates = path(from, leg)
    from = coordinates[coordinates.length - 1]
    const distance = lengthMiles(coordinates)
    segments.push({ name: 'Road', coordinates, distance, time_seconds: distance * 600, rough_surface: false, instruction: '', surface_type: 'residential' })
  }
  const coordinates = segments.flatMap((s, i) => (i === 0 ? s.coordinates : s.coordinates.slice(1)))
  const distance = segments.reduce((sum, s) => sum + s.distance, 0)
  const tip = segments[1].coordinates[segments[1].coordinates.length - 1]
  return {
    coordinates,
    distance,
    time_seconds: distance * 600,
    bbox: [0, 0, 0, 0],
    segments,
    pois: [
      { type: 'crossing', lat: 0, lng: 0, mile: 0.5 },
      { type: 'crossing', lat: 0, lng: 0, mile: 1.2 },
      { type: 'water', lat: 0, lng: 0, mile: 2 },
    ],
    elevation: {
      points: [0, 1, 1.2, 1.4, 2.4].map((mile, i) => ({ distance_miles: mile, elevation_ft: [800, 800, 840, 800, 810][i], lat: 0, lng: 0 })),
      total_gain_ft: 50,
      total_loss_ft: 40,
      max_elevation_ft: 840,
      min_elevation_ft: 800,
    },
    waypoints: [CARMEL, tip, coordinates[coordinates.length - 1]],
  }
}

describe('cutRoute', () => {
  it('removes a spur and shifts everything after it', () => {
    const route = routeWithSpur()
    const [spur] = findPointlessDetours(route)
    expect(spur.rejoin_meters).toBeLessThan(5)

    const cut = cutRoute(route, spur.from_index, spur.to_index)
    expect(cut.distance).toBeCloseTo(2, 2)
    expect(lengthMiles(cut.coordinates)).toBeCloseTo(2, 2)
    expect(cut.time_seconds).toBeCloseTo(1200, -1)
    expect(cut.segments.reduce((sum, s) => sum + s.distance, 0)).toBeCloseTo(2, 2)
    expect(findPointlessDetours(cut)).toEqual([])
    expect(routePoints(cut)).toHaveLength(cut.coordinates.length)

    // The crossing on the spur goes; the fountain after it is 0.4 mi earlier.
    expect(cut.pois?.map((p) => [p.type, p.mile])).toEqual([['crossing', 0.5], ['water', 1.6]])
    expect(cut.elevation.points.map((p) => p.distance_miles)).toEqual([0, 1, 2])
    expect(cut.elevation.total_gain_ft).toBe(10)
    expect(cut.elevation.total_loss_ft).toBe(0)
    expect(cut.elevation.max_elevation_ft).toBe(810)
    expect(cut.waypoints).toHaveLength(2)
  })

  it('returns the route unchanged when there is nothing between the points', () => {
    const route = routeWithSpur()
    expect(cutRoute(route, 5, 5)).toBe(route)
  })
})

describe('splitRoute', () => {
  it('splits into a part ending at the point and a part starting there, with distances, stops and climb shared out', () => {
    const route = routeWithSpur()
    const at = 20 // the end of the first mile
    const [head, tail] = splitRoute(route, at)
    expect(head.coordinates[head.coordinates.length - 1]).toEqual(route.coordinates[at])
    expect(tail.coordinates[0]).toEqual(route.coordinates[at])
    expect(head.distance).toBeCloseTo(1, 2)
    expect(head.distance + tail.distance).toBeCloseTo(route.distance, 6)
    expect(head.coordinates.length + tail.coordinates.length - 1).toBe(route.coordinates.length)
    expect(head.pois!.map((p) => p.mile)).toEqual([0.5])
    expect(tail.pois!.map((p) => Math.round(p.mile * 10) / 10)).toEqual([0.2, 1])
    expect(tail.elevation.points[0].distance_miles).toBe(0)
    expect(head.elevation.total_gain_ft + tail.elevation.total_gain_ft).toBeCloseTo(50, 0)
    expect(head.elevation.total_loss_ft + tail.elevation.total_loss_ft).toBeCloseTo(40, 0)
  })
})

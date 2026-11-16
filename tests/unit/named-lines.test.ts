import { describe, expect, it } from 'vitest'
import { findLocalNamedLines, nearestRoadName } from '@/lib/geocoding/named-lines'
import { roadNameCore } from '@/lib/road-names'

const SCALE = 1e5
const near = { lat: 39.97, lng: -86.13 }

/** An index like scripts/extract-osm-data.mts writes, built from [name, kind, [lat, lng][]] ways. */
function index(ways: Array<[string, number, Array<[number, number]>]>): Parameters<typeof findLocalNamedLines>[0] {
  const keys: string[] = []
  const keyWays: number[][] = []
  const flat: number[] = []
  const points: number[] = []
  ways.forEach(([name, kind, coords], wayIndex) => {
    flat.push(points.length / 2, coords.length, kind)
    for (const [lat, lng] of coords) points.push(Math.round(lat * SCALE), Math.round(lng * SCALE))
    let k = keys.indexOf(name)
    if (k < 0) {
      k = keys.push(name) - 1
      keyWays.push([])
    }
    keyWays[k].push(wayIndex)
  })
  const byCore = new Map<string, number[]>()
  keys.forEach((key, i) => byCore.set(roadNameCore(key), [...(byCore.get(roadNameCore(key)) ?? []), i]))
  return { index: { scale: SCALE, keys, key_ways: keyWays, ways: flat }, points: Int32Array.from(points), byCore }
}

const data = index([
  ['Keystone Parkway', 0, [[39.96, -86.12], [39.98, -86.12]]],
  ['Keystone Way', 0, [[39.96, -86.11], [39.98, -86.11]]],
  ['White River', 1, [[39.96, -86.14], [39.98, -86.14]]],
  ['West 116th Street', 0, [[39.957, -86.15], [39.957, -86.1]]],
  ['West 116th Street', 0, [[39.957, -87.5], [39.957, -87.4]]], // same name, far away
  ['US 31', 0, [[39.95, -86.16], [39.99, -86.16]]],
])

describe('findLocalNamedLines', () => {
  it('prefers the exact road over others sharing its core name', () => {
    expect(findLocalNamedLines(data, 'Keystone Pkwy', near, 12_000, false)?.matched_names).toEqual(['Keystone Parkway'])
    expect(findLocalNamedLines(data, 'Keystone', near, 12_000, false)?.matched_names.sort()).toEqual([
      'Keystone Parkway',
      'Keystone Way',
    ])
  })

  it('only returns ways within reach of the start', () => {
    expect(findLocalNamedLines(data, '116th St', near, 12_000, false)?.lines).toHaveLength(1)
  })

  it('finds rivers only when asked for waterways', () => {
    expect(findLocalNamedLines(data, 'White River', near, 12_000, false)).toBeNull()
    expect(findLocalNamedLines(data, 'White River', near, 12_000, true)?.lines).toHaveLength(1)
  })

  it('matches route numbers', () => {
    expect(findLocalNamedLines(data, 'US-31', near, 12_000, false)?.matched_names).toEqual(['US 31'])
    expect(findLocalNamedLines(data, 'Nowhere Road', near, 12_000, false)).toBeNull()
  })

  it('returns [lng, lat] lines', () => {
    const [line] = findLocalNamedLines(data, 'Keystone Parkway', near, 12_000, false)!.lines
    expect(line[0]).toEqual([-86.12, 39.96])
  })
})

describe('nearestRoadName', () => {
  it('names a point beside a road, including the middle of a long segment', () => {
    // Vertices are ~1.1 km apart; the label has to come from the segment, not a vertex.
    const roads = index([
      ['West 116th Street', 0, [[39.957, -86.15], [39.957, -86.14]]],
      ['Spring Mill Road', 0, [[39.96, -86.13], [39.98, -86.13]]],
    ])
    const beside116th = nearestRoadName(roads, 39.95718, -86.145, 50)
    expect(beside116th).toBe('West 116th Street')
    expect(nearestRoadName(roads, 39.97, -86.135, 50)).toBeNull()
  })

  it('finds a road just across a tile edge from the point', () => {
    // The index is built in ~2 km tiles; one edge runs along lat 39.96.
    const roads = index([['Edge Road', 0, [[39.9598, -86.15], [39.9598, -86.14]]]])
    expect(nearestRoadName(roads, 39.9602, -86.145, 50)).toBe('Edge Road')
    expect(nearestRoadName(roads, 39.9594, -86.145, 50)).toBe('Edge Road')
  })

  it('prefers the street name over a route number on the same way and ignores rivers', () => {
    const keys = ['SR 37', 'Range Line Road', 'White River']
    const flat = [0, 2, 0, 2, 2, 1]
    const points = Int32Array.from(
      [39.96, -86.12, 39.98, -86.12, 39.96, -86.121, 39.98, -86.121].map((n) => Math.round(n * SCALE))
    )
    const dual = {
      index: { scale: SCALE, keys, key_ways: [[0], [0], [1]], ways: flat },
      points,
      byCore: new Map<string, number[]>(),
    }
    expect(nearestRoadName(dual, 39.97, -86.12005, 50)).toBe('Range Line Road')
    expect(nearestRoadName(dual, 39.97, -86.121, 50)).toBeNull()
  })
})

describe('findLocalNamedLines with county roads and directions', () => {
  const roads = index([
    ['East 250 South', 0, [[39.96, -86.12], [39.96, -86.1]]],
    ['County Road 250 North', 0, [[39.99, -86.12], [39.99, -86.1]]],
    ['West 250th Street', 0, [[39.98, -86.12], [39.98, -86.1]]],
    ['East Michigan Street', 0, [[39.97, -86.12], [39.97, -86.1]]],
    ['West Michigan Street', 0, [[39.97, -86.16], [39.97, -86.14]]],
  ])
  const names = (query: string) => findLocalNamedLines(roads, query, near, 12_000, false)?.matched_names.sort()

  it('finds a county road under any of its spellings', () => {
    for (const query of ['CR250', 'CR 250', 'County Road 250']) {
      expect(names(query), query).toEqual(['County Road 250 North', 'East 250 South'])
    }
    expect(names('CR 250 S')).toEqual(['East 250 South'])
  })

  it('matches E to East and keeps the west side out', () => {
    expect(names('E Michigan')).toEqual(['East Michigan Street'])
    expect(names('East Michigan St')).toEqual(['East Michigan Street'])
    expect(names('Michigan Street')).toEqual(['East Michigan Street', 'West Michigan Street'])
  })
})

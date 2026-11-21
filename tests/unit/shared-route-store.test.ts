import { describe, expect, it } from 'vitest'
import {
  getSharedRoute,
  isShareableRoute,
  isShareId,
  memoryShareStore,
  saveSharedRoute,
  shareTtlSeconds,
} from '@/lib/shared-route-store'
import type { LiveRoute } from '@/lib/types'

function route(overrides: Record<string, unknown> = {}): LiveRoute {
  return {
    id: 'route_1',
    distance_miles: 5.1,
    estimated_minutes: 50,
    elevation_gain_ft: 120,
    elevation_loss_ft: 118,
    geojson: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'Monon Trail', surface_type: 'greenway' },
          geometry: { type: 'LineString', coordinates: [[-86.12, 39.97], [-86.121, 39.971]] },
        },
      ],
    },
    surface_breakdown: {},
    summary: 'A 5.1 mi loop',
    waypoints_used: [[39.97, -86.12]],
    bbox: [-86.121, 39.97, -86.12, 39.971],
    ...overrides,
  } as LiveRoute
}

describe('share store', () => {
  it('saves a route under a fresh id and gives it back', async () => {
    const store = memoryShareStore()
    const id = await saveSharedRoute(route(), store)
    expect(isShareId(id)).toBe(true)
    expect(await getSharedRoute(id, store)).toMatchObject({ id: 'route_1', distance_miles: 5.1 })
  })

  it('forgets a link once it expires', async () => {
    let now = 0
    const store = memoryShareStore(() => now)
    await store.save('a', route(), 60)
    now = 59_000
    expect(await store.load('a')).not.toBeNull()
    now = 61_000
    expect(await store.load('a')).toBeNull()
  })

  it('in memory, keeps the newest links when it is full', async () => {
    const store = memoryShareStore(() => 0, 2)
    for (const id of ['a', 'b', 'c']) await store.save(id, route(), 60)
    expect(await store.load('a')).toBeNull()
    expect(await store.load('c')).not.toBeNull()
  })

  it("doesn't look up ids that can't be share ids", async () => {
    const store = memoryShareStore()
    await store.save('x', route(), 60)
    expect(await getSharedRoute('x', store)).toBeNull()
    expect(await getSharedRoute('../../etc', store)).toBeNull()
  })

  it('keeps links 30 days unless SHARE_TTL_DAYS says otherwise', () => {
    expect(shareTtlSeconds({} as NodeJS.ProcessEnv)).toBe(30 * 86_400)
    expect(shareTtlSeconds({ SHARE_TTL_DAYS: '7' } as unknown as NodeJS.ProcessEnv)).toBe(7 * 86_400)
    expect(shareTtlSeconds({ SHARE_TTL_DAYS: 'soon' } as unknown as NodeJS.ProcessEnv)).toBe(30 * 86_400)
  })
})

describe('isShareableRoute', () => {
  it('accepts a route the app made', () => {
    expect(isShareableRoute(route())).toBe(true)
  })

  it('refuses arbitrary JSON and malformed routes', () => {
    expect(isShareableRoute({ hello: 'world' })).toBe(false)
    expect(isShareableRoute(route({ distance_miles: -1 }))).toBe(false)
    expect(isShareableRoute(route({ distance_miles: 5000 }))).toBe(false)
    expect(isShareableRoute(route({ bbox: [1, 2, 3] }))).toBe(false)
    expect(isShareableRoute(route({ geojson: { type: 'FeatureCollection', features: [] } }))).toBe(false)
    expect(
      isShareableRoute(
        route({
          geojson: {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }],
          },
        })
      )
    ).toBe(false)
    expect(
      isShareableRoute(
        route({
          geojson: {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [['a', 'b']] } }],
          },
        })
      )
    ).toBe(false)
  })
})

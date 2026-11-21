import { describe, expect, it } from 'vitest'
import {
  getSharedRoute,
  isShareableParsed,
  isShareableRequest,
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
    const id = await saveSharedRoute({ route: route(), parsed, request }, store)
    expect(isShareId(id)).toBe(true)
    const shared = await getSharedRoute(id, store)
    expect(shared?.route).toMatchObject({ id: 'route_1', distance_miles: 5.1 })
    // The request travels with it, so the route can be refined.
    expect(shared?.parsed).toEqual(parsed)
    expect(shared?.request?.start).toEqual({ lat: 39.97, lng: -86.128 })
  })

  it('reads a link saved as the route alone, from before the request travelled with it', async () => {
    const store = memoryShareStore()
    const id = '2a9b5e8a-5fe0-40ee-9cee-bcfaa09ffd7d'
    await store.save(id, route() as never, 60)
    expect(await getSharedRoute(id, store)).toEqual({ route: route() })
  })

  it('forgets a link once it expires', async () => {
    let now = 0
    const store = memoryShareStore(() => now)
    await store.save('a', { route: route() }, 60)
    now = 59_000
    expect(await store.load('a')).not.toBeNull()
    now = 61_000
    expect(await store.load('a')).toBeNull()
  })

  it('in memory, keeps the newest links when it is full', async () => {
    const store = memoryShareStore(() => 0, 2)
    for (const id of ['a', 'b', 'c']) await store.save(id, { route: route() }, 60)
    expect(await store.load('a')).toBeNull()
    expect(await store.load('c')).not.toBeNull()
  })

  it("doesn't look up ids that can't be share ids", async () => {
    const store = memoryShareStore()
    await store.save('x', { route: route() }, 60)
    expect(await getSharedRoute('x', store)).toBeNull()
    expect(await getSharedRoute('../../etc', store)).toBeNull()
  })

  it('keeps links 30 days unless SHARE_TTL_DAYS says otherwise', () => {
    expect(shareTtlSeconds({} as NodeJS.ProcessEnv)).toBe(30 * 86_400)
    expect(shareTtlSeconds({ SHARE_TTL_DAYS: '7' } as unknown as NodeJS.ProcessEnv)).toBe(7 * 86_400)
    expect(shareTtlSeconds({ SHARE_TTL_DAYS: 'soon' } as unknown as NodeJS.ProcessEnv)).toBe(30 * 86_400)
  })
})

const parsed = {
  start_location: { type: 'named_place', place_name: 'Carmel City Center' },
  distance: { target_miles: 5 },
  constraints: { include_places: [], avoid_places: [], avoid_roads: ['116th Street'], stay_near: [], loop: true },
} as never
const request = {
  start: { lat: 39.97, lng: -86.128 },
  start_name: 'Carmel City Center',
  interpretation: '',
  geocoded_constraints: { include_places: [], avoid_places: [], avoid_roads: [], stay_near: [] },
} as never

describe('isShareableParsed and isShareableRequest', () => {
  it('accept what the app sends', () => {
    expect(isShareableParsed(parsed)).toBe(true)
    expect(isShareableRequest(request)).toBe(true)
  })

  it('refuse requests without a start, with oversized text or too many places', () => {
    expect(isShareableParsed({ distance: { target_miles: 5 } })).toBe(false)
    expect(isShareableParsed({ ...(parsed as object), notes: 'x'.repeat(5000) })).toBe(false)
    expect(isShareableRequest({ ...(request as object), start: { lat: 'here' } })).toBe(false)
    const crowded = { include_places: Array.from({ length: 60 }, () => ({ name: 'a' })), avoid_places: [], avoid_roads: [], stay_near: [] }
    expect(isShareableRequest({ ...(request as object), geocoded_constraints: crowded })).toBe(false)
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

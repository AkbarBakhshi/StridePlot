/**
 * Route-quality regression checks against the local GraphHopper (npm run test:routes).
 * They call the orchestrator directly with fixed parameters, so no Anthropic or Mapbox
 * calls are made; road geometry comes from data/named-lines (npm run extract-osm-data).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { findNamedLines } from '@/lib/geocoding/overpass'
import { getOptionDistanceToleranceMiles } from '@/lib/distance-plan'
import { addStopToRoute, generateWithGraphHopper } from '@/lib/orchestrator/graphhopper-route'
import { addLinesToCells, cellsNear, familiarShare, type CellKey } from '@/lib/run-history'
import { detourMiles, findPointlessDetours } from '@/lib/scoring/detours'
import { analyzeOverlap, measureBacktrackRatio } from '@/lib/scoring/loop-quality'
import { milesAlongLines } from '@/lib/scoring/avoided-sections'
import { countStops } from '@/lib/route-amenities'
import { loadLitGrid, routeLighting } from '@/lib/lighting'
import type { GeneratedRoute, GenerateRouteRequest, ParsedRouteRequest, RunnerNeeds } from '@/lib/types'
import { routeFrom } from '../unit/helpers'

const GRAPHHOPPER_URL = process.env.GRAPHHOPPER_URL ?? 'http://localhost:8989'
const CARMEL_CITY_CENTER = { lat: 39.97007627, lng: -86.12779232 }
/** Whitestown, west of Zionsville (off Main Street, west of the Mills Drive roundabout): a thin network, ~4.6 mi from a restroom. */
const WEST_OF_ZIONSVILLE = { lat: 39.952, lng: -86.352 }
/** The Monon Trail at 96th Street. */
const MONON_96TH = { lat: 39.9269, lng: -86.1263 }
/** The Main Street roundabout at Mills Drive, Whitestown. */
const WHITESTOWN_ROUNDABOUT = { lat: 39.9511, lng: -86.3453 }
const EMPTY_GEO = { include_places: [], avoid_places: [], avoid_roads: [], stay_near: [] }

const graphhopperUp = await fetch(`${GRAPHHOPPER_URL}/health`, { signal: AbortSignal.timeout(2000) })
  .then((res) => res.ok)
  .catch(() => false)

function parsed(miles: number, options: { outAndBack?: boolean; needs?: Partial<RunnerNeeds>; avoidRoads?: string[] } = {}) {
  return {
    start_location: { type: 'named_place', place_name: 'Carmel City Center' },
    distance: { target_miles: miles },
    surface_preferences: { preferred: ['sidewalk', 'greenway', 'trail'], avoid: ['highway', 'primary_road'] },
    constraints: {
      include_places: [],
      avoid_places: [],
      avoid_roads: options.avoidRoads ?? [],
      stay_near: [],
      loop: !options.outAndBack,
      out_and_back: !!options.outAndBack,
      point_to_point: false,
    },
    elevation_preference: null,
    time_of_day: null,
    runner_needs: {
      minimize_stops: false,
      uninterrupted_miles: null,
      water: false,
      restroom: false,
      restroom_within_miles: null,
      max_miles_between_water: null,
      prefer_shade: false,
      prefer_new: false,
      ...options.needs,
    },
  } satisfies ParsedRouteRequest
}

async function generate(request: Partial<GenerateRouteRequest> & { parsed: ParsedRouteRequest }) {
  return (await generateFull(request)).options
}

async function generateFull(request: Partial<GenerateRouteRequest> & { parsed: ParsedRouteRequest }) {
  const result = await generateWithGraphHopper({
    start: CARMEL_CITY_CENTER,
    geocoded_constraints: EMPTY_GEO,
    ...request,
    parsed: request.parsed as unknown as Record<string, unknown>,
  } as GenerateRouteRequest)
  expect(result.success, result.error).toBe(true)
  return { options: [result.route!, ...(result.alternatives ?? [])], calls: result.iterations }
}

const coordinates = (route: GeneratedRoute): [number, number][] =>
  route.geojson.features.flatMap((f) =>
    f.geometry.type === 'LineString' ? f.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]) : []
  )

describe.skipIf(!graphhopperUp)('route quality (GraphHopper)', () => {
  let plain: GeneratedRoute[]
  beforeAll(async () => {
    plain = await generate({ parsed: parsed(5) })
  })

  it('a 5 mi loop offers several options inside the distance window, without doubling back', () => {
    const window = getOptionDistanceToleranceMiles(5)
    expect(plain.length).toBeGreaterThanOrEqual(2)
    for (const route of plain) expect(Math.abs(route.distance_miles - 5)).toBeLessThanOrEqual(window + 0.01)
    expect(measureBacktrackRatio(routeFrom(coordinates(plain[0])))).toBeLessThan(0.1)
  })

  it('an out-and-back hits the distance', async () => {
    const [top] = await generate({ parsed: parsed(4, { outAndBack: true }) })
    expect(Math.abs(top.distance_miles - 4)).toBeLessThanOrEqual(getOptionDistanceToleranceMiles(4) + 0.01)
  })

  it('a water request passes a fountain', async () => {
    const [top] = await generate({ parsed: parsed(6, { needs: { water: true } }) })
    expect(top.pois?.some((p) => p.type === 'water')).toBe(true)
  })

  it('keeps to the distance when a restroom is too far, and offers the route that reaches it second', async () => {
    // In Whitestown the nearest mapped restroom is ~4.6 mi away by path, so no 8 mi loop reaches it.
    const [top, second] = await generate({
      start: WEST_OF_ZIONSVILLE,
      parsed: parsed(8, { needs: { restroom: true, restroom_within_miles: 3 } }),
    })
    expect(Math.abs(top.distance_miles - 8)).toBeLessThanOrEqual(getOptionDistanceToleranceMiles(8) + 0.01)
    expect(top.score?.warnings.join()).toMatch(/No restroom along this route — the closest is 4\.\d mi away by path/)

    expect(second.pois?.some((p) => p.type === 'restroom')).toBe(true)
    expect(second.distance_miles).toBeGreaterThan(8.4)
    expect(second.distance_miles).toBeLessThan(9)
    expect(second.score?.warnings.join()).toContain('No restroom in the first 3 mi')
    expect(second.score?.warnings.join()).toContain('longer than you asked for (8 mi)')
    expect(analyzeOverlap(routeFrom(coordinates(second))).total_ratio).toBeLessThan(0.5)
  })

  it('"two restroom stops" picks a route that passes two, and says so when an option has fewer', async () => {
    const options = await generate({
      start: CARMEL_CITY_CENTER,
      parsed: parsed(14, { needs: { restroom: true, restroom_stops: 2 } }),
    })
    expect(countStops(options[0].pois ?? [], 'restroom', options[0].distance_miles)).toBeGreaterThanOrEqual(2)
    for (const option of options.slice(1)) {
      const stops = countStops(option.pois ?? [], 'restroom', option.distance_miles)
      if (stops === 1) expect(option.score?.warnings.join()).toContain('Only 1 restroom stop along this route (you wanted 2)')
    }
  })

  it('a restroom by the start is not a stop on the way, even passed again at the finish', async () => {
    // Starting beside a park's toilets: a loop passes them at mile 0 and at the end.
    const options = await generate({
      start: { lat: 39.969438, lng: -86.1292 },
      parsed: parsed(13.1, { needs: { restroom: true, restroom_stops: 2 } }),
    })
    for (const option of options) {
      const counted = countStops(option.pois ?? [], 'restroom', option.distance_miles)
      if (counted < 2) expect(option.score?.warnings.join(), `${option.distance_miles} mi option`).toMatch(/restroom/)
    }
    expect(countStops(options[0].pois ?? [], 'restroom', options[0].distance_miles)).toBeGreaterThanOrEqual(2)
  })

  it('a stop picked on the map is added as a side trip, priced, and meets the request', async () => {
    const start = MONON_96TH
    const request = { start, parsed: parsed(14, { needs: { restroom: true, restroom_stops: 2 } }), geocoded_constraints: EMPTY_GEO }
    const options = await generate(request)
    const short = options.find((o) => o.missing_stops?.includes('restroom') && o.nearby_stops?.some((s) => s.type === 'restroom'))
    expect(short, 'an option short of restrooms with one nearby').toBeDefined()
    const stop = short!.nearby_stops!.find((s) => s.type === 'restroom')!
    const added = await addStopToRoute({ request: request as unknown as GenerateRouteRequest, route: short!, stop })
    expect(added.success, added.error).toBe(true)
    const route = added.route!
    expect(route.pois?.some((p) => p.type === 'restroom' && p.lat === stop.lat && p.lng === stop.lng)).toBe(true)
    expect(countStops(route.pois ?? [], 'restroom', route.distance_miles)).toBeGreaterThan(
      countStops(short!.pois ?? [], 'restroom', short!.distance_miles)
    )
    // About the side trip and no more: out to the stop and back, plus a little.
    expect(added.added_miles!).toBeGreaterThan(0)
    expect(added.added_miles!).toBeLessThan(((stop.off_route_m * 2) / 1609.344) * 1.8 + 0.2)
    expect(route.distance_miles).toBeCloseTo(short!.distance_miles + added.added_miles!, 1)
    expect(route.added_stops).toEqual([stop])
    expect(route.score?.failures ?? []).toEqual([])
  })

  it('does not leave a main road for a side street only to rejoin it a block later', async () => {
    const options = await generate({
      start: WHITESTOWN_ROUNDABOUT,
      parsed: parsed(8, { needs: { restroom: true, restroom_within_miles: 4 } }),
    })
    for (const option of options) {
      const segments = option.geojson.features.flatMap((f) =>
        f.geometry.type === 'LineString'
          ? [
              {
                name: String(f.properties?.name ?? ''),
                coordinates: f.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]),
                distance: Number(f.properties?.distance ?? 0),
                time_seconds: 0,
                rough_surface: false,
                instruction: '',
                surface_type: f.properties?.surface_type,
              },
            ]
          : []
      )
      const detours = findPointlessDetours({ ...routeFrom(coordinates(option)), segments }, option.waypoints_used)
      expect(detourMiles(detours), `${option.distance_miles} mi option`).toBeLessThan(0.1)
    }
  })

  it('"minimize stops" has no more traffic lights than the plain route', async () => {
    const [top] = await generate({ parsed: parsed(5, { needs: { minimize_stops: true } }) })
    expect(top.stops!.traffic_signals).toBeLessThanOrEqual(plain[0].stops!.traffic_signals)
  })

  it('an avoided road is kept off, sidepaths included', async () => {
    const road = await findNamedLines('116th Street', CARMEL_CITY_CENTER)
    expect(road, 'needs data/named-lines (npm run extract-osm-data)').not.toBeNull()
    const [top] = await generate({
      parsed: parsed(5, { avoidRoads: ['116th Street'] }),
      geocoded_constraints: {
        ...EMPTY_GEO,
        avoid_roads: [{ name: '116th Street', bbox: road!.bbox, lines: road!.lines }],
      },
    })
    expect(milesAlongLines(coordinates(top), road!.lines, 25)).toBeLessThan(0.1)
  })

  it('a section marked on the map is avoided', async () => {
    const marked = plain[0].geojson.features
      .filter((f) => f.geometry.type === 'LineString' && f.geometry.coordinates.length > 1)
      .sort((a, b) => Number(b.properties?.distance ?? 0) - Number(a.properties?.distance ?? 0))[0]
    const line = (marked.geometry as GeoJSON.LineString).coordinates as [number, number][]
    const [top] = await generate({ parsed: parsed(5), avoid_lines: [{ id: 'test', name: 'marked section', line }] })
    expect(milesAlongLines(coordinates(top), [line], 20)).toBeLessThan(0.1)
  })

  it('"somewhere new" steers away from routes already run', async () => {
    const cells = new Set<CellKey>()
    addLinesToCells(plain.map(coordinates), cells)
    const [top] = await generate({
      parsed: parsed(5, { needs: { prefer_new: true } }),
      familiar_cells: cellsNear(cells, CARMEL_CITY_CENTER, 8000),
    })
    expect(familiarShare(coordinates(top), cells)).toBeLessThan(0.6)
    expect(top.highlights?.some((h) => /new to you|All new ground/.test(h))).toBe(true)
  })

  it('a 20 mi loop across the White River still offers several options (R-22)', async () => {
    const options = await generate({ parsed: parsed(20) })
    expect(options.length).toBeGreaterThanOrEqual(3)
    for (const option of options) expect(option.score?.failures ?? []).toEqual([])
  })

  it('a loop where the road network is thin offers more than one clean option (R-22)', async () => {
    const options = await generate({ start: WEST_OF_ZIONSVILLE, parsed: parsed(5) })
    expect(options.filter((o) => (o.score?.failures ?? []).length === 0).length).toBeGreaterThanOrEqual(2)
  })

  it('a request with water, restrooms and few stops stays inside the engine-call budget (R-16)', async () => {
    const { calls } = await generateFull({ parsed: parsed(8, { needs: { water: true, restroom: true, minimize_stops: true } }) })
    expect(calls).toBeLessThanOrEqual(160)
  })

  it('"well-lit streets" puts more of the route on streets mapped as lit (R-12)', async () => {
    const grid = await loadLitGrid()
    expect(grid, 'data/lit-grid.json is missing: npm run extract-osm-data').not.toBeNull()
    const downtown = { lat: 39.7684, lng: -86.1581 }
    const [plainTop] = await generate({ start: downtown, parsed: parsed(4) })
    const [litTop] = await generate({ start: downtown, parsed: parsed(4, { needs: { prefer_lit: true } }) })
    const share = (route: GeneratedRoute) => routeLighting(grid!, coordinates(route)).lit_share
    expect(share(litTop)).toBeGreaterThan(share(plainTop) + 0.1)
    expect(litTop.highlights?.some((h) => /mapped as lit/.test(h))).toBe(true)
  })
})

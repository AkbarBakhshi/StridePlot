import type { ElevationPoint, ElevationProfile, RoutePoi, SurfaceType } from '../types'
import type { RouteResult, RouteSegment } from './route-result'
import type { GraphHopperCustomModel } from './graphhopper-custom-model'
import { loadNamedLines, nearestRoadName } from '../geocoding/named-lines'

const GRAPHHOPPER_URL = process.env.GRAPHHOPPER_URL || 'http://localhost:8989'
/** Only needed for the hosted GraphHopper Directions API; self-hosted servers ignore it. */
const GRAPHHOPPER_API_KEY = process.env.GRAPHHOPPER_API_KEY
const GRAPHHOPPER_PROFILE = process.env.GRAPHHOPPER_PROFILE || 'run'
const REQUEST_TIMEOUT_MS = 15000

/** Same easy running pace Valhalla is configured with (~10:40 min/mile). */
const RUNNING_SPEED_KMH = 9
const METERS_PER_MILE = 1609.344
const METERS_TO_FEET = 3.28084
const MAX_ELEVATION_POINTS = 300

const DETAILS = ['street_name', 'street_ref', 'road_class', 'surface', 'foot_network', 'footway', 'crossing'] as const
type DetailName = (typeof DETAILS)[number]

/** Crossing pieces closer than this (e.g. both halves of a crossing split by a traffic island) are one stop. */
const MERGE_CROSSINGS_MILES = 0.025
const CROSSING_TYPES: Record<string, RoutePoi['type']> = {
  traffic_signals: 'traffic_signal',
  marked: 'crossing',
  unmarked: 'crossing',
  uncontrolled: 'crossing',
  railway: 'railway_crossing',
  railway_barrier: 'railway_crossing',
}
const CROSSING_SEVERITY: Record<RoutePoi['type'], number> = {
  traffic_signal: 3,
  railway_crossing: 2,
  crossing: 1,
  water: 0,
  restroom: 0,
}

const UNPAVED_SURFACES = new Set([
  'unpaved', 'compacted', 'fine_gravel', 'gravel', 'ground', 'dirt', 'grass', 'sand', 'wood',
])
const GREENWAY_NAME = /\b(trail|greenway|path|towpath|monon|canal|walk|riverwalk|parkway trail)\b/i
/** Short connectors. Their own class would paint a different color across a trail or sidewalk. */
const INHERIT_FOOTWAY = new Set(['crossing', 'traffic_island', 'link'])
const PEDESTRIAN_FACILITY = new Set<SurfaceType>(['trail', 'greenway', 'sidewalk', 'residential_quiet'])
/** Sidewalks and sidepaths are usually unnamed. Borrow the road they run beside, not one a block away. */
const NAMED_FROM_ROAD = new Set<SurfaceType>(['sidewalk', 'greenway'])
const NEARBY_ROAD_METERS = 50

type RawSurface = SurfaceType | 'inherit'

export interface GraphHopperRoute extends RouteResult {
  elevation: ElevationProfile
  /** Snapped input/via points as [lat, lng] */
  waypoints: [number, number][]
}

export class GraphHopperError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

interface GhPath {
  distance: number
  time: number
  ascend?: number
  descend?: number
  bbox?: [number, number, number, number]
  points: { coordinates: number[][] }
  snapped_waypoints?: { coordinates: number[][] }
  instructions?: Array<{ text: string; street_name?: string; interval: [number, number]; sign: number }>
  details?: Partial<Record<DetailName, Array<[number, number, string | null]>>>
}

interface RoundTripOptions {
  start: [number, number]
  distance_meters: number
  seed: number
  heading?: number
  custom_model: GraphHopperCustomModel
}

interface PointToPointOptions {
  points: [number, number][]
  custom_model: GraphHopperCustomModel
  heading?: number
}

/** A loop of roughly `distance_meters` that returns to `start`. Different seeds give different loops. */
export function requestRoundTrip(options: RoundTripOptions): Promise<GraphHopperRoute> {
  return requestGraphHopper({
    points: [toLngLat(options.start)],
    algorithm: 'round_trip',
    'round_trip.distance': Math.round(options.distance_meters),
    'round_trip.seed': options.seed,
    ...(options.heading != null ? { headings: [Math.round(options.heading) % 360], heading_penalty: 300 } : {}),
    custom_model: options.custom_model,
  })
}

/** A route through `points` in order ([lat, lng]). */
export function requestPointToPoint(options: PointToPointOptions): Promise<GraphHopperRoute> {
  return requestGraphHopper({
    points: options.points.map(toLngLat),
    ...(options.heading != null ? { headings: [Math.round(options.heading) % 360], heading_penalty: 300 } : {}),
    custom_model: options.custom_model,
  })
}

async function requestGraphHopper(body: Record<string, unknown>): Promise<GraphHopperRoute> {
  const url = new URL('/route', GRAPHHOPPER_URL)
  if (GRAPHHOPPER_API_KEY) url.searchParams.set('key', GRAPHHOPPER_API_KEY)

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile: GRAPHHOPPER_PROFILE,
      'ch.disable': true,
      elevation: true,
      points_encoded: false,
      instructions: true,
      locale: 'en',
      details: DETAILS,
      ...body,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })

  const data = (await response.json().catch(() => ({}))) as { paths?: GhPath[]; message?: string }
  if (!response.ok || !data.paths?.[0]) {
    throw new GraphHopperError(
      `GraphHopper routing failed (${response.status}): ${data.message ?? 'no route returned'}`,
      response.status
    )
  }

  return toRouteResult(data.paths[0])
}

function toLngLat([lat, lng]: [number, number]): [number, number] {
  return [lng, lat]
}

async function toRouteResult(path: GhPath): Promise<GraphHopperRoute> {
  const raw = path.points.coordinates
  const coordinates = raw.map(([lng, lat]) => [lat, lng] as [number, number])
  const totalMiles = path.distance / METERS_PER_MILE
  const timeSeconds = (path.distance / 1000 / RUNNING_SPEED_KMH) * 3600

  const edgeCount = Math.max(coordinates.length - 1, 0)
  const detail = (name: DetailName) => expandDetail(path.details?.[name], edgeCount)
  const streetNames = detail('street_name')
  const streetRefs = detail('street_ref')
  const roadClasses = detail('road_class')
  const surfaces = detail('surface')
  const footNetworks = detail('foot_network')

  const names = streetNames.map((name, i) => name || streetRefs[i] || '')
  const surfaceTypes = classifyEdges(roadClasses, surfaces, footNetworks, names, detail('footway'))
  const namedLines = await loadNamedLines()
  if (namedLines) applyNearbyRoadNames(names, surfaceTypes, coordinates, namedLines)

  const instructionAt = new Map<number, string>()
  for (const instruction of path.instructions ?? []) {
    if (!instructionAt.has(instruction.interval[0])) instructionAt.set(instruction.interval[0], instruction.text)
  }

  // Split into segments wherever the surface class, name, or maneuver changes.
  const edgeMiles = coordinates.slice(1).map((c, i) => haversineMiles(coordinates[i], c))
  const rawTotal = edgeMiles.reduce((a, b) => a + b, 0)
  const scale = rawTotal > 0 ? totalMiles / rawTotal : 1

  const segments: RouteSegment[] = []
  let segStart = 0
  for (let i = 1; i <= edgeCount; i++) {
    const boundary =
      i === edgeCount ||
      surfaceTypes[i] !== surfaceTypes[segStart] ||
      names[i] !== names[segStart] ||
      instructionAt.has(i)
    if (!boundary) continue

    const miles = edgeMiles.slice(segStart, i).reduce((a, b) => a + b, 0) * scale
    segments.push({
      name: names[segStart] || 'Unnamed',
      coordinates: coordinates.slice(segStart, i + 1),
      distance: miles,
      time_seconds: (miles * METERS_PER_MILE) / 1000 / RUNNING_SPEED_KMH * 3600,
      rough_surface: UNPAVED_SURFACES.has(surfaces[segStart] ?? ''),
      instruction: instructionAt.get(segStart) ?? '',
      surface_type: surfaceTypes[segStart],
    })
    segStart = i
  }

  const bbox: [number, number, number, number] = path.bbox ?? computeBbox(coordinates)

  return {
    coordinates,
    distance: totalMiles,
    time_seconds: timeSeconds,
    bbox,
    segments,
    pois: extractCrossings(path.details?.crossing, coordinates, edgeMiles, scale),
    raw_response: { distance: path.distance, ascend: path.ascend, descend: path.descend },
    elevation: buildElevationProfile(raw, edgeMiles, scale, surfaceTypes, path),
    waypoints: (path.snapped_waypoints?.coordinates ?? []).map(([lng, lat]) => [lat, lng] as [number, number]),
  }
}

/** Expand GraphHopper's [from, to, value] intervals into one value per edge between consecutive points. */
function expandDetail(
  intervals: Array<[number, number, string | null]> | undefined,
  edgeCount: number
): (string | null)[] {
  const values = new Array<string | null>(edgeCount).fill(null)
  for (const [from, to, value] of intervals ?? []) {
    for (let i = from; i < to && i < edgeCount; i++) values[i] = value == null ? null : String(value)
  }
  return values
}

/** Turn crossing intervals into one stop per physical crossing, located along the route. */
function extractCrossings(
  intervals: Array<[number, number, string | null]> | undefined,
  coordinates: [number, number][],
  edgeMiles: number[],
  scale: number
): RoutePoi[] {
  const mileAt: number[] = [0]
  for (const miles of edgeMiles) mileAt.push(mileAt[mileAt.length - 1] + miles * scale)

  const stops: RoutePoi[] = []
  for (const [from, to, value] of intervals ?? []) {
    const type = CROSSING_TYPES[String(value ?? '')]
    if (!type) continue
    const mid = Math.min(coordinates.length - 1, Math.floor((from + to) / 2))
    const mile = mileAt[mid] ?? 0
    const previous = stops[stops.length - 1]
    if (previous && mile - previous.mile <= MERGE_CROSSINGS_MILES) {
      if (CROSSING_SEVERITY[type] > CROSSING_SEVERITY[previous.type]) previous.type = type
      continue
    }
    const [lat, lng] = coordinates[mid]
    stops.push({ type, lat, lng, mile: Math.round(mile * 100) / 100 })
  }
  return stops
}

/**
 * One surface per edge, using OSM road class, surface, and the `footway` tag.
 * Crossings and links take the color of the path they interrupt, and an
 * unclassified stretch of a road that is otherwise a main road keeps that color.
 */
export function classifyEdges(
  roadClasses: (string | null)[],
  surfaces: (string | null)[],
  footNetworks: (string | null)[],
  names: string[],
  footways: (string | null)[] = []
): SurfaceType[] {
  const raw = roadClasses.map((roadClass, i) =>
    classifyEdge(roadClass, surfaces[i] ?? null, footNetworks[i] ?? null, names[i] ?? '', footways[i] ?? null)
  )
  const resolved = raw.map((value, i) => (value === 'inherit' ? inheritedSurface(raw, i) : value))

  const busyNames = new Set<string>()
  resolved.forEach((surface, i) => {
    const name = normalizeRoadName(names[i])
    if (surface === 'primary_road' && name) busyNames.add(name)
  })
  return resolved.map((surface, i) => {
    const roadClass = roadClasses[i]
    const name = normalizeRoadName(names[i])
    if (surface === 'residential' && name && busyNames.has(name) && (roadClass === 'unclassified' || roadClass === 'road')) {
      return 'primary_road'
    }
    return surface
  })
}

export function classifyEdge(
  roadClass: string | null,
  surface: string | null,
  footNetwork: string | null,
  name: string,
  footway: string | null = null
): RawSurface {
  const unpaved = UNPAVED_SURFACES.has(surface ?? '')
  const foot = (footway ?? '').toLowerCase()
  switch (roadClass) {
    case 'motorway':
    case 'trunk':
      return 'highway'
    case 'primary':
    case 'secondary':
    case 'tertiary':
      return 'primary_road'
    case 'living_street':
      return 'residential_quiet'
    case 'track':
    case 'bridleway':
      return 'trail'
    case 'path':
    case 'cycleway':
      return unpaved ? 'trail' : 'greenway'
    case 'service':
      return unpaved ? 'trail' : 'residential'
    case 'footway':
    case 'pedestrian':
    case 'steps':
    case 'platform':
    case 'corridor':
      if (foot === 'sidewalk') return 'sidewalk'
      if (foot === 'alley') return 'residential_quiet'
      if (foot === 'access_aisle') return 'residential'
      if (INHERIT_FOOTWAY.has(foot)) return 'inherit'
      if (unpaved) return 'trail'
      if ((footNetwork && footNetwork !== 'missing') || GREENWAY_NAME.test(name)) return 'greenway'
      // A footway with no footway=sidewalk tag is a path. Steps, platforms, and
      // pedestrian streets are still walking infrastructure, so they stay sidewalks.
      if (roadClass === 'footway') return 'greenway'
      return 'sidewalk'
    default:
      return 'residential'
  }
}

function inheritedSurface(raw: RawSurface[], index: number): SurfaceType {
  let prev: SurfaceType | null = null
  let next: SurfaceType | null = null
  for (let i = index - 1; i >= 0; i--) {
    if (raw[i] !== 'inherit') {
      prev = raw[i] as SurfaceType
      break
    }
  }
  for (let i = index + 1; i < raw.length; i++) {
    if (raw[i] !== 'inherit') {
      next = raw[i] as SurfaceType
      break
    }
  }
  if (prev && prev === next) return prev
  if (prev && !next) return prev
  if (next && !prev) return next
  if (prev && next) {
    if (PEDESTRIAN_FACILITY.has(prev) && !PEDESTRIAN_FACILITY.has(next)) return prev
    if (PEDESTRIAN_FACILITY.has(next) && !PEDESTRIAN_FACILITY.has(prev)) return next
    return prev
  }
  return 'sidewalk'
}

/** Fill blank sidewalk and greenway edges with the road they run alongside. */
function applyNearbyRoadNames(
  names: string[],
  surfaceTypes: SurfaceType[],
  coordinates: [number, number][],
  namedLines: NonNullable<Awaited<ReturnType<typeof loadNamedLines>>>
) {
  for (let i = 0; i < names.length; i++) {
    if (names[i] || !NAMED_FROM_ROAD.has(surfaceTypes[i])) continue
    const [lat1, lng1] = coordinates[i]
    const [lat2, lng2] = coordinates[i + 1] ?? coordinates[i]
    const name = nearestRoadName(namedLines, (lat1 + lat2) / 2, (lng1 + lng2) / 2, NEARBY_ROAD_METERS)
    if (name) names[i] = name
  }
}

function normalizeRoadName(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase()
}

function buildElevationProfile(
  raw: number[][],
  edgeMiles: number[],
  scale: number,
  surfaceTypes: SurfaceType[],
  path: GhPath
): ElevationProfile {
  const step = Math.max(1, Math.ceil(raw.length / MAX_ELEVATION_POINTS))
  const points: ElevationPoint[] = []
  let cumulative = 0
  let max = -Infinity
  let min = Infinity

  for (let i = 0; i < raw.length; i++) {
    if (i > 0) cumulative += edgeMiles[i - 1] * scale
    const [lng, lat, elevationMeters = 0] = raw[i]
    const elevationFt = elevationMeters * METERS_TO_FEET
    max = Math.max(max, elevationFt)
    min = Math.min(min, elevationFt)
    if (i % step === 0 || i === raw.length - 1) {
      points.push({
        distance_miles: Math.round(cumulative * 1000) / 1000,
        elevation_ft: Math.round(elevationFt),
        lat,
        lng,
        surface_type: surfaceTypes[Math.min(i, surfaceTypes.length - 1)],
      })
    }
  }

  return {
    points,
    total_gain_ft: Math.round((path.ascend ?? 0) * METERS_TO_FEET),
    total_loss_ft: Math.round((path.descend ?? 0) * METERS_TO_FEET),
    max_elevation_ft: Math.round(max === -Infinity ? 0 : max),
    min_elevation_ft: Math.round(min === Infinity ? 0 : min),
  }
}

function computeBbox(coords: [number, number][]): [number, number, number, number] {
  const bbox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [lat, lng] of coords) {
    bbox[0] = Math.min(bbox[0], lng)
    bbox[1] = Math.min(bbox[1], lat)
    bbox[2] = Math.max(bbox[2], lng)
    bbox[3] = Math.max(bbox[3], lat)
  }
  return bbox
}

function haversineMiles(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b[0] - a[0])
  const dLng = toRad(b[1] - a[1])
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2
  return 3958.8 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

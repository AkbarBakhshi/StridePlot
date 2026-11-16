import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { countyRoad, roadDirection, roadFullName, roadNameCore, routeNumber, sameRoad } from '../road-names'

/**
 * Named roads, trails and rivers from the local OSM extract (see scripts/extract-osm-data.mts),
 * so "avoid Range Line Road" and "stay near the Monon" don't depend on a public Overpass server.
 */

const LINE_KIND_WATERWAY = 1

interface NamedLinesIndex {
  scale: number
  keys: string[]
  key_ways: number[][]
  /** [offset, pointCount, kind] per way */
  ways: number[]
}

interface LoadedIndex {
  index: NamedLinesIndex
  points: Int32Array
  /** roadNameCore → key indices */
  byCore: Map<string, number[]>
  /** Built on first nearest-road lookup. */
  spatial?: SpatialIndex
}

/** ~44 m. A sidewalk sits well inside one cell of the road it follows. */
const CELL_DEG = 0.0004
/** Route numbers are a worse label than the local street name on the same way. */
const ROUTE_REF = /^(?:I|US|SR|CR|IN)[\s-]*\d/i

interface SpatialIndex {
  /** cell id → way indices that pass through the cell */
  cells: Map<number, number[]>
  /** Every name/ref key attached to the way */
  wayNames: string[][]
}

let loading: Promise<LoadedIndex | null> | null = null

export function loadNamedLines(): Promise<LoadedIndex | null> {
  loading ??= (async () => {
    const base = process.env.NAMED_LINES_FILE ?? path.join(process.cwd(), 'data', 'named-lines.json')
    try {
      const [json, bin] = await Promise.all([readFile(base, 'utf8'), readFile(base.replace(/\.json$/, '.bin'))])
      const index = JSON.parse(json) as NamedLinesIndex
      const points = new Int32Array(bin.buffer, bin.byteOffset, bin.byteLength / 4)
      const byCore = new Map<string, number[]>()
      index.keys.forEach((key, i) => {
        const core = roadNameCore(key)
        if (!core) return
        const list = byCore.get(core)
        if (list) list.push(i)
        else byCore.set(core, [i])
      })
      return { index, points, byCore }
    } catch {
      return null
    }
  })()
  return loading
}

/**
 * Ways matching a road/trail name (or route number) with any point within `radiusMeters`
 * of `near`, as [lng, lat] lines with the names that matched. Null when nothing matched.
 */
export function findLocalNamedLines(
  data: LoadedIndex,
  name: string,
  near: { lat: number; lng: number },
  radiusMeters: number,
  includeWaterways: boolean
): { matched_names: string[]; lines: [number, number][][] } | null {
  const { index, points, byCore } = data
  const number = routeNumber(name)
  const county = countyRoad(name)
  let keyIndices: number[]
  if (number || county) {
    // "CR250" is "County Road 250 North", "East 250 South" and "S 250 E" in different counties' data.
    const pattern = number ? new RegExp(`(^|[^0-9])${number}([^0-9a-z]|$)`, 'i') : null
    keyIndices = index.keys.flatMap((key, i) =>
      (county && countyRoad(key) && sameRoad(key, name)) ||
      (number && (routeNumber(key) === number || (/^[A-Z]{1,3}[ -]?\d/i.test(key) && pattern!.test(key))))
        ? [i]
        : []
    )
  } else {
    // "East Michigan" leaves West Michigan Street alone; plain "Michigan" takes both.
    const direction = roadDirection(name)
    keyIndices = (byCore.get(roadNameCore(name)) ?? []).filter((i) => {
      const keyDirection = roadDirection(index.keys[i])
      return !direction || !keyDirection || keyDirection === direction
    })
    // "Keystone Parkway" shouldn't pull in Keystone Way; fall back to the core only without an exact match.
    const fullName = roadFullName(name)
    const exact = keyIndices.filter((i) => roadFullName(index.keys[i]) === fullName)
    if (exact.length > 0) keyIndices = exact
  }
  if (keyIndices.length === 0) return null

  const radiusLat = radiusMeters / 111_320
  const radiusLng = radiusLat / Math.cos((near.lat * Math.PI) / 180)
  const nearLat = near.lat * index.scale
  const nearLng = near.lng * index.scale
  const reachLat = radiusLat * index.scale
  const reachLng = radiusLng * index.scale

  const matchedNames = new Set<string>()
  const seenWays = new Set<number>()
  const lines: [number, number][][] = []
  for (const keyIndex of keyIndices) {
    for (const wayIndex of index.key_ways[keyIndex]) {
      if (seenWays.has(wayIndex)) continue
      seenWays.add(wayIndex)
      const [offset, count, kind] = index.ways.slice(wayIndex * 3, wayIndex * 3 + 3)
      if (kind === LINE_KIND_WATERWAY && !includeWaterways) continue
      let inReach = false
      for (let p = offset; p < offset + count; p++) {
        const dLat = (points[p * 2] - nearLat) / reachLat
        const dLng = (points[p * 2 + 1] - nearLng) / reachLng
        if (dLat * dLat + dLng * dLng <= 1) {
          inReach = true
          break
        }
      }
      if (!inReach) continue
      const line: [number, number][] = []
      for (let p = offset; p < offset + count; p++) {
        line.push([points[p * 2 + 1] / index.scale, points[p * 2] / index.scale])
      }
      lines.push(line)
      matchedNames.add(index.keys[keyIndex])
    }
  }
  return lines.length > 0 ? { matched_names: [...matchedNames], lines } : null
}

/**
 * Name of the nearest road or trail within `radiusMeters` of a point.
 * Rivers are skipped. A way tagged with both a street name and a route number
 * uses the street name. Null when nothing is close enough — a path through a
 * park should not inherit a road a block away.
 */
export function nearestRoadName(
  data: LoadedIndex,
  lat: number,
  lng: number,
  radiusMeters: number
): string | null {
  const spatial = spatialIndex(data)
  const reach = Math.ceil(radiusMeters / 40) + 1
  const cy = Math.floor((lat + 90) / CELL_DEG)
  const cx = Math.floor((lng + 180) / CELL_DEG)
  const seen = new Set<number>()
  let bestName: string | null = null
  let bestMeters = radiusMeters

  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const ways = spatial.cells.get((cy + dy) * 1_000_000 + (cx + dx))
      if (!ways) continue
      for (const wayIndex of ways) {
        if (seen.has(wayIndex)) continue
        seen.add(wayIndex)
        const meters = wayDistanceMeters(data, wayIndex, lat, lng)
        if (meters > bestMeters) continue
        const name = labelForWay(spatial.wayNames[wayIndex])
        if (!name) continue
        bestMeters = meters
        bestName = name
      }
    }
  }
  return bestName
}

function spatialIndex(data: LoadedIndex): SpatialIndex {
  if (data.spatial) return data.spatial
  const { index, points } = data
  const wayCount = Math.floor(index.ways.length / 3)
  const wayNames: string[][] = Array.from({ length: wayCount }, () => [])
  index.keys.forEach((key, keyIndex) => {
    for (const wayIndex of index.key_ways[keyIndex] ?? []) {
      if (wayIndex >= 0 && wayIndex < wayCount) wayNames[wayIndex].push(key)
    }
  })

  const buckets = new Map<number, Set<number>>()
  const add = (cell: number, wayIndex: number) => {
    const set = buckets.get(cell)
    if (set) set.add(wayIndex)
    else buckets.set(cell, new Set([wayIndex]))
  }
  for (let wayIndex = 0; wayIndex < wayCount; wayIndex++) {
    const [offset, count, kind] = index.ways.slice(wayIndex * 3, wayIndex * 3 + 3)
    if (kind === LINE_KIND_WATERWAY || count < 2) continue
    for (let p = offset; p < offset + count - 1; p++) {
      const lat1 = points[p * 2] / index.scale
      const lng1 = points[p * 2 + 1] / index.scale
      const lat2 = points[(p + 1) * 2] / index.scale
      const lng2 = points[(p + 1) * 2 + 1] / index.scale
      const steps = Math.max(1, Math.ceil(Math.hypot(lat2 - lat1, lng2 - lng1) / (CELL_DEG / 2)))
      for (let s = 0; s <= steps; s++) {
        const t = s / steps
        const lat = lat1 + (lat2 - lat1) * t
        const lng = lng1 + (lng2 - lng1) * t
        add(Math.floor((lat + 90) / CELL_DEG) * 1_000_000 + Math.floor((lng + 180) / CELL_DEG), wayIndex)
      }
    }
  }

  const cells = new Map<number, number[]>()
  for (const [cell, set] of buckets) cells.set(cell, [...set])
  data.spatial = { cells, wayNames }
  return data.spatial
}

function labelForWay(names: string[] | undefined): string | null {
  if (!names || names.length === 0) return null
  return names.find((name) => !ROUTE_REF.test(name)) ?? names[0]
}

function wayDistanceMeters(data: LoadedIndex, wayIndex: number, lat: number, lng: number): number {
  const { index, points } = data
  const [offset, count] = index.ways.slice(wayIndex * 3, wayIndex * 3 + 2)
  let best = Infinity
  for (let p = offset; p < offset + count - 1; p++) {
    const meters = pointSegmentMeters(
      lat,
      lng,
      points[p * 2] / index.scale,
      points[p * 2 + 1] / index.scale,
      points[(p + 1) * 2] / index.scale,
      points[(p + 1) * 2 + 1] / index.scale
    )
    if (meters < best) best = meters
  }
  return best
}

/** Distance in meters from a point to a segment. The query point is the local origin. */
function pointSegmentMeters(
  lat: number,
  lng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const mLat = 111_320
  const mLng = 111_320 * Math.cos((lat * Math.PI) / 180)
  const ax = (aLng - lng) * mLng
  const ay = (aLat - lat) * mLat
  const bx = (bLng - lng) * mLng
  const by = (bLat - lat) * mLat
  const abx = bx - ax
  const aby = by - ay
  const len2 = abx * abx + aby * aby
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * abx + ay * aby) / len2))
  return Math.hypot(ax + abx * t, ay + aby * t)
}

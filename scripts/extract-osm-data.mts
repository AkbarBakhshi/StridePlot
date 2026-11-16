/**
 * Build the runner data that GraphHopper doesn't carry from the routing OSM extract:
 *   data/amenities.json   public drinking water and restrooms
 *   data/shade-grid.json  tree cover rasterised to ~110 m cells (woods/forests, parks, tree rows)
 *   data/named-lines.json + .bin  named roads, trails and rivers, for "avoid X Road" / "stay near Y"
 *   data/lit-grid.json    streets and paths tagged lit=yes / lit=no, rasterised to ~45 m cells
 *   data/coverage.json    where the extract has data (~5 km cells), to turn away starts outside it early
 *
 *   npm run extract-osm-data                 # uses OSM_FILE or the Indiana extract
 *   OSM_FILE=path/to/region.osm.pbf npm run extract-osm-data
 */
import { createReadStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { OSMTransform } from 'osm-pbf-parser-node'

type AmenityType = 'water' | 'restroom'

interface OsmEntity {
  type: 'node' | 'way' | 'relation' | undefined
  id: number
  lat?: number
  lon?: number
  refs?: number[]
  members?: Array<{ type: string; ref: number; role: string }>
  tags?: Record<string, string>
}

const OSM_FILE = process.env.OSM_FILE ?? 'valhalla/custom_files/indiana-latest.osm.pbf'
const DATA_DIR = process.env.DATA_DIR ?? 'data'
const NODE_TAGS = ['amenity', 'access', 'name', 'drinking_water']
const AREA_TAGS = [...NODE_TAGS, 'natural', 'landuse', 'leisure', 'type', 'highway', 'waterway', 'ref', 'lit']
const NOT_PUBLIC = new Set(['private', 'no', 'customers', 'permit', 'delivery'])

/** Must match src/lib/shade.ts, which reads them back from the file. */
const CELL_LAT = 0.001
const CELL_LNG = 0.0013
const FULL_SHADE = 2
const PARTIAL_SHADE = 1
/** Fine enough that a parallel street a block away falls in other cells. Read back by src/lib/lighting.ts. */
const LIT_CELL_LAT = 0.0004
const LIT_CELL_LNG = 0.0005
const LIT = 2
const UNLIT = 1
const LIT_VALUES = new Set(['yes', '24/7', 'automatic', 'limited', 'sunset-sunrise', 'dusk-dawn', 'interval'])
/** Read back by src/lib/coverage.ts. */
const COVERAGE_CELL_DEG = 0.05
/** Node counts are capped here; the reader only needs to tell a road network from a few stray ways. */
const COVERAGE_MAX_COUNT = 1000
/** Must match src/lib/geocoding/named-lines.ts. */
const LINE_SCALE = 1e5
const LINE_KIND_ROAD = 0
const LINE_KIND_WATERWAY = 1
const NAMED_WATERWAYS = new Set(['river', 'stream', 'canal'])
const SKIPPED_HIGHWAYS = new Set(['proposed', 'construction', 'abandoned', 'platform', 'bus_stop', 'elevator'])
/** ~5 m: keeps corridors accurate while dropping most nodes on straight roads. */
const SIMPLIFY_DEGREES = 0.000045

function amenityTypes(tags: Record<string, string> | undefined): AmenityType[] {
  if (!tags || NOT_PUBLIC.has(tags.access ?? '')) return []
  const types: AmenityType[] = []
  if (tags.amenity === 'drinking_water' || tags.drinking_water === 'yes') types.push('water')
  if (tags.amenity === 'toilets') types.push('restroom')
  return types
}

function shadeValue(tags: Record<string, string> | undefined): number {
  if (!tags) return 0
  if (tags.natural === 'wood' || tags.landuse === 'forest') return FULL_SHADE
  if (tags.natural === 'tree_row' || tags.leisure === 'park' || tags.leisure === 'nature_reserve') return PARTIAL_SHADE
  return 0
}

async function* entities(file: string): AsyncGenerator<OsmEntity> {
  const stream = createReadStream(file).pipe(
    new OSMTransform({ withTags: { node: NODE_TAGS, way: AREA_TAGS, relation: AREA_TAGS } })
  )
  for await (const chunk of stream as AsyncIterable<OsmEntity[]>) {
    for (const item of chunk) yield item
  }
}

const startedAt = Date.now()
const log = (message: string) => console.log(`${message} (${((Date.now() - startedAt) / 1000).toFixed(0)}s)`)

// Pass 1: amenity nodes, plus the ways and multipolygons that need node coordinates.
const amenityItems: Array<[AmenityType, number, number, string?]> = []
const amenityWays: Array<{ types: AmenityType[]; refs: number[]; name?: string }> = []
const shadeWays: Array<{ value: number; refs: number[]; line: boolean }> = []
const shadeRelations: Array<{ value: number; wayIds: number[] }> = []
const namedWays: Array<{ name?: string; ref?: string; kind: number; refs: number[] }> = []
const litWays: Array<{ value: number; refs: number[] }> = []

for await (const entity of entities(OSM_FILE)) {
  if (entity.type === 'node') {
    for (const type of amenityTypes(entity.tags)) {
      amenityItems.push([type, round(entity.lat!), round(entity.lon!), entity.tags?.name])
    }
  } else if (entity.type === 'way' && entity.refs && entity.refs.length > 1) {
    const types = amenityTypes(entity.tags)
    if (types.length > 0) amenityWays.push({ types, refs: entity.refs, name: entity.tags?.name })
    const value = shadeValue(entity.tags)
    if (value > 0) shadeWays.push({ value, refs: entity.refs, line: entity.tags?.natural === 'tree_row' })
    const tags = entity.tags
    if (tags?.highway && tags.lit && !SKIPPED_HIGHWAYS.has(tags.highway)) {
      if (LIT_VALUES.has(tags.lit)) litWays.push({ value: LIT, refs: entity.refs })
      else if (tags.lit === 'no' || tags.lit === 'disused') litWays.push({ value: UNLIT, refs: entity.refs })
    }
    if (tags?.highway && !SKIPPED_HIGHWAYS.has(tags.highway) && (tags.name || tags.ref)) {
      namedWays.push({ name: tags.name, ref: tags.ref, kind: LINE_KIND_ROAD, refs: entity.refs })
    } else if (tags?.waterway && NAMED_WATERWAYS.has(tags.waterway) && tags.name) {
      namedWays.push({ name: tags.name, kind: LINE_KIND_WATERWAY, refs: entity.refs })
    }
  } else if (entity.type === 'relation' && entity.tags?.type === 'multipolygon') {
    const value = shadeValue(entity.tags)
    const wayIds = (entity.members ?? []).filter((m) => m.type === 'way').map((m) => m.ref)
    if (value > 0 && wayIds.length > 0) shadeRelations.push({ value, wayIds })
  }
}
log(`pass 1: ${amenityItems.length} amenity nodes, ${amenityWays.length} amenity buildings, ${shadeWays.length} shade ways, ${shadeRelations.length} shade multipolygons, ${namedWays.length} named lines, ${litWays.length} ways tagged lit`)

// Pass 2: member ways of multipolygons (relations come after ways in the file).
const relationWayRefs = new Map<number, number[]>()
for (const relation of shadeRelations) for (const id of relation.wayIds) relationWayRefs.set(id, [])
for await (const entity of entities(OSM_FILE)) {
  if (entity.type === 'relation') break
  if (entity.type === 'way' && relationWayRefs.has(entity.id)) relationWayRefs.set(entity.id, entity.refs ?? [])
}
log(`pass 2: ${relationWayRefs.size} multipolygon member ways`)

// Pass 3: coordinates for every node those ways reference.
const wantedIds: number[] = []
for (const way of [...amenityWays, ...shadeWays, ...namedWays, ...litWays]) for (const ref of way.refs) wantedIds.push(ref)
for (const refs of relationWayRefs.values()) wantedIds.push(...refs)
const nodeIds = Float64Array.from(new Set(wantedIds)).sort()
const nodeLat = new Float64Array(nodeIds.length).fill(NaN)
const nodeLng = new Float64Array(nodeIds.length).fill(NaN)
// Nodes per coarse cell: where the routing graph has data. Edge cells hold only the few
// nodes of ways that cross the region's boundary, so the count is kept for the reader to judge.
const coverage = new Map<number, Map<number, number>>()
const countNode = (row: number, col: number) => {
  let rowCells = coverage.get(row)
  if (!rowCells) coverage.set(row, (rowCells = new Map()))
  rowCells.set(col, Math.min(COVERAGE_MAX_COUNT, (rowCells.get(col) ?? 0) + 1))
}
for await (const entity of entities(OSM_FILE)) {
  if (entity.type === 'way' || entity.type === 'relation') break
  if (entity.type !== 'node') continue
  countNode(Math.floor(entity.lat! / COVERAGE_CELL_DEG), Math.floor(entity.lon! / COVERAGE_CELL_DEG))
  const index = findNode(entity.id)
  if (index >= 0) {
    nodeLat[index] = entity.lat!
    nodeLng[index] = entity.lon!
  }
}
log(`pass 3: resolved ${nodeIds.length} nodes`)

function findNode(id: number): number {
  let lo = 0
  let hi = nodeIds.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (nodeIds[mid] === id) return mid
    if (nodeIds[mid] < id) lo = mid + 1
    else hi = mid - 1
  }
  return -1
}

function coordsOf(refs: number[]): Array<[number, number]> {
  const coords: Array<[number, number]> = []
  for (const ref of refs) {
    const index = findNode(ref)
    if (index >= 0 && !Number.isNaN(nodeLat[index])) coords.push([nodeLat[index], nodeLng[index]])
  }
  return coords
}

// Amenity buildings → centre points.
for (const way of amenityWays) {
  const coords = coordsOf(way.refs)
  if (coords.length === 0) continue
  const lat = coords.reduce((sum, c) => sum + c[0], 0) / coords.length
  const lng = coords.reduce((sum, c) => sum + c[1], 0) / coords.length
  for (const type of way.types) amenityItems.push([type, round(lat), round(lng), way.name])
}

type Cells = Map<number, Map<number, number>>

/** Keeps the highest value written to a cell. */
function markCell(cells: Cells, row: number, col: number, value: number) {
  let rowCells = cells.get(row)
  if (!rowCells) cells.set(row, (rowCells = new Map()))
  if ((rowCells.get(col) ?? 0) < value) rowCells.set(col, value)
}

/** Rows as runs of equal value: { row: [startCol, endCol, value, ...] }. */
function encodeRows(cells: Cells): { rows: Record<number, number[]>; count: number } {
  const rows: Record<number, number[]> = {}
  let count = 0
  for (const [row, rowCells] of [...cells.entries()].sort((a, b) => a[0] - b[0])) {
    const cols = [...rowCells.keys()].sort((a, b) => a - b)
    const runs: number[] = []
    for (const col of cols) {
      const value = rowCells.get(col)!
      const last = runs.length - 3
      if (last >= 0 && runs[last + 1] === col - 1 && runs[last + 2] === value) runs[last + 1] = col
      else runs.push(col, col, value)
    }
    rows[row] = runs
    count += cols.length
  }
  return { rows, count }
}

/** Marks every cell a line passes through, sampling at half a cell. */
function markLineCells(cells: Cells, coords: Array<[number, number]>, cellLat: number, cellLng: number, value: number) {
  for (let i = 1; i < coords.length; i++) {
    const [lat1, lng1] = coords[i - 1]
    const [lat2, lng2] = coords[i]
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(lat2 - lat1) / cellLat, Math.abs(lng2 - lng1) / cellLng) * 2))
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      markCell(cells, Math.floor((lat1 + t * (lat2 - lat1)) / cellLat), Math.floor((lng1 + t * (lng2 - lng1)) / cellLng), value)
    }
  }
}

// Shade → grid cells. Polygons are filled even-odd across all their rings, so
// multipolygon holes (clearings, lakes) stay unshaded without assembling rings.
const cells: Cells = new Map()
const mark = (row: number, col: number, value: number) => markCell(cells, row, col, value)

function fillPolygon(rings: Array<Array<[number, number]>>, value: number) {
  const segments: Array<[number, number, number, number]> = []
  let minLat = Infinity
  let maxLat = -Infinity
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      segments.push([ring[i - 1][0], ring[i - 1][1], ring[i][0], ring[i][1]])
      minLat = Math.min(minLat, ring[i][0])
      maxLat = Math.max(maxLat, ring[i][0])
    }
  }
  if (segments.length === 0) return
  let filled = false
  for (let row = Math.floor(minLat / CELL_LAT); row <= Math.floor(maxLat / CELL_LAT); row++) {
    const y = (row + 0.5) * CELL_LAT
    const xs: number[] = []
    for (const [lat1, lng1, lat2, lng2] of segments) {
      if (lat1 <= y !== lat2 <= y) xs.push(lng1 + ((y - lat1) / (lat2 - lat1)) * (lng2 - lng1))
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let col = Math.ceil(xs[i] / CELL_LNG - 0.5); col <= Math.floor(xs[i + 1] / CELL_LNG - 0.5); col++) {
        mark(row, col, value)
        filled = true
      }
    }
  }
  // Pocket parks smaller than a cell still shade the cell they sit in.
  if (!filled) {
    const ring = rings[0]
    const lat = ring.reduce((sum, c) => sum + c[0], 0) / ring.length
    const lng = ring.reduce((sum, c) => sum + c[1], 0) / ring.length
    mark(Math.floor(lat / CELL_LAT), Math.floor(lng / CELL_LNG), value)
  }
}

function markLine(coords: Array<[number, number]>, value: number) {
  markLineCells(cells, coords, CELL_LAT, CELL_LNG, value)
}

for (const way of shadeWays) {
  const coords = coordsOf(way.refs)
  if (coords.length < 2) continue
  const closed = way.refs[0] === way.refs[way.refs.length - 1]
  if (way.line || !closed) markLine(coords, way.value)
  else fillPolygon([coords], way.value)
}
for (const relation of shadeRelations) {
  const rings = relation.wayIds.map((id) => coordsOf(relationWayRefs.get(id) ?? [])).filter((c) => c.length > 1)
  if (rings.length > 0) fillPolygon(rings, relation.value)
}

const { rows, count: cellCount } = encodeRows(cells)

const amenityCounts = amenityItems.reduce<Record<string, number>>(
  (acc, [type]) => ({ ...acc, [type]: (acc[type] ?? 0) + 1 }),
  {}
)
const source = path.basename(OSM_FILE)
const generatedAt = new Date().toISOString()
await mkdir(DATA_DIR, { recursive: true })
await writeFile(
  path.join(DATA_DIR, 'amenities.json'),
  JSON.stringify({ source, generated_at: generatedAt, items: amenityItems })
)
await writeFile(
  path.join(DATA_DIR, 'shade-grid.json'),
  JSON.stringify({ source, generated_at: generatedAt, cell_lat: CELL_LAT, cell_lng: CELL_LNG, rows })
)
log(`wrote ${DATA_DIR}/amenities.json ${JSON.stringify(amenityCounts)} and ${DATA_DIR}/shade-grid.json (${cellCount} shaded cells)`)

// Lighting → fine grid cells; a cell any lit way crosses counts as lit.
const litCells: Cells = new Map()
for (const way of litWays) markLineCells(litCells, coordsOf(way.refs), LIT_CELL_LAT, LIT_CELL_LNG, way.value)
const lit = encodeRows(litCells)
await writeFile(
  path.join(DATA_DIR, 'lit-grid.json'),
  JSON.stringify({ source, generated_at: generatedAt, cell_lat: LIT_CELL_LAT, cell_lng: LIT_CELL_LNG, rows: lit.rows })
)
log(`wrote ${DATA_DIR}/lit-grid.json (${lit.count} cells)`)

const covered = encodeRows(coverage)
await writeFile(
  path.join(DATA_DIR, 'coverage.json'),
  JSON.stringify({ source, generated_at: generatedAt, cell_lat: COVERAGE_CELL_DEG, cell_lng: COVERAGE_CELL_DEG, rows: covered.rows })
)
log(`wrote ${DATA_DIR}/coverage.json (${covered.count} cells)`)

// Named lines: coordinates as scaled Int32 [lat, lng] pairs in a .bin file; the JSON
// index lists each name/ref with its ways as [offset, pointCount, kind] triples.
const keyIndex = new Map<string, number>()
const keys: string[] = []
const keyWays: number[][] = []
const ways: number[] = []
const points: number[] = []
for (const way of namedWays) {
  const coords = simplify(coordsOf(way.refs))
  if (coords.length < 2) continue
  const wayIndex = ways.length / 3
  ways.push(points.length / 2, coords.length, way.kind)
  for (const [lat, lng] of coords) points.push(Math.round(lat * LINE_SCALE), Math.round(lng * LINE_SCALE))
  for (const key of new Set([way.name, way.ref].filter((k): k is string => !!k))) {
    let index = keyIndex.get(key)
    if (index === undefined) {
      index = keys.length
      keyIndex.set(key, index)
      keys.push(key)
      keyWays.push([])
    }
    keyWays[index].push(wayIndex)
  }
}
await writeFile(path.join(DATA_DIR, 'named-lines.bin'), Buffer.from(Int32Array.from(points).buffer))
await writeFile(
  path.join(DATA_DIR, 'named-lines.json'),
  JSON.stringify({ source, generated_at: generatedAt, scale: LINE_SCALE, keys, key_ways: keyWays, ways })
)
log(`wrote ${DATA_DIR}/named-lines.json + .bin (${keys.length} names, ${ways.length / 3} ways, ${points.length / 2} points)`)

/** Douglas–Peucker on [lat, lng], with longitude scaled so the tolerance is roughly metric. */
function simplify(coords: Array<[number, number]>): Array<[number, number]> {
  if (coords.length < 3) return coords
  const lngScale = Math.cos((coords[0][0] * Math.PI) / 180)
  const keep = new Uint8Array(coords.length)
  keep[0] = keep[coords.length - 1] = 1
  const stack: Array<[number, number]> = [[0, coords.length - 1]]
  while (stack.length > 0) {
    const [first, last] = stack.pop()!
    const [ay, ax] = [coords[first][0], coords[first][1] * lngScale]
    const [by, bx] = [coords[last][0], coords[last][1] * lngScale]
    const length = Math.hypot(by - ay, bx - ax)
    let farthest = -1
    let farthestDistance = SIMPLIFY_DEGREES
    for (let i = first + 1; i < last; i++) {
      const [py, px] = [coords[i][0], coords[i][1] * lngScale]
      const distance =
        length === 0
          ? Math.hypot(py - ay, px - ax)
          : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length
      if (distance > farthestDistance) {
        farthest = i
        farthestDistance = distance
      }
    }
    if (farthest >= 0) {
      keep[farthest] = 1
      stack.push([first, farthest], [farthest, last])
    }
  }
  return coords.filter((_, i) => keep[i])
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

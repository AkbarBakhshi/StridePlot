import path from 'node:path'
import { gridCell, gridLoader, gridValue, type CellGrid } from './cell-grid'
import { gridRectangles } from './grid-areas'

/**
 * Street lighting from OpenStreetMap `lit=*` tags, rasterised to ~45 m cells by
 * `npm run extract-osm-data`. Cell values: 2 = a way tagged lit crosses it, 1 = only ways
 * tagged unlit. Most streets carry no tag at all, so "unknown" is the common answer.
 */
export type LitGrid = CellGrid

const LIT = 2
const UNLIT = 1
const LIT_FILE = process.env.LIT_FILE || path.join(process.cwd(), 'data', 'lit-grid.json')
/** ~220 m blocks for the routing engine; a lit street crossing one marks about a fifth of it. */
const AREA_BLOCK_CELLS = 5
const AREA_THRESHOLD = 0.15

export const loadLitGrid = gridLoader<LitGrid>(LIT_FILE, 'lit-street preferences are')

export type Lighting = 'lit' | 'unlit' | 'unknown'

/**
 * Lighting at a point. The cell and its neighbours count, so a sidewalk beside a lit
 * road (often a separate, untagged way) counts as lit, but a street a block away doesn't.
 */
export function lightingAt(grid: LitGrid, lat: number, lng: number): Lighting {
  const [row, col] = gridCell(grid, lat, lng)
  let best = 0
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) best = Math.max(best, gridValue(grid, row + dr, col + dc))
  }
  return best >= LIT ? 'lit' : best === UNLIT ? 'unlit' : 'unknown'
}

export interface RouteLighting {
  lit_share: number
  unlit_share: number
  /** No lighting tag nearby: most of OSM. */
  unknown_share: number
}

/** Distance-weighted lighting over a route of [lat, lng] points. */
export function routeLighting(grid: LitGrid, coordinates: [number, number][]): RouteLighting {
  const miles: Record<Lighting, number> = { lit: 0, unlit: 0, unknown: 0 }
  let total = 0
  for (let i = 1; i < coordinates.length; i++) {
    const [lat1, lng1] = coordinates[i - 1]
    const [lat2, lng2] = coordinates[i]
    const length = Math.hypot(lat2 - lat1, (lng2 - lng1) * Math.cos((lat1 * Math.PI) / 180))
    miles[lightingAt(grid, (lat1 + lat2) / 2, (lng1 + lng2) / 2)] += length
    total += length
  }
  if (total === 0) return { lit_share: 0, unlit_share: 0, unknown_share: 1 }
  return { lit_share: miles.lit / total, unlit_share: miles.unlit / total, unknown_share: miles.unknown / total }
}

/** Ground with lit streets near a point, as rectangles the routing engine can prefer. */
export function litAreas(
  grid: LitGrid,
  center: { lat: number; lng: number },
  radiusMeters: number,
  maxPolygons: number
): GeoJSON.Polygon[] {
  return gridRectangles({
    cellLat: grid.cell_lat,
    cellLng: grid.cell_lng,
    cellWeight: (row, col) => (gridValue(grid, row, col) >= LIT ? 1 : 0),
    center,
    radiusMeters,
    blockCells: AREA_BLOCK_CELLS,
    threshold: AREA_THRESHOLD,
    maxPolygons,
  })
}

/** One line for the route card on how much of the route is mapped as lit. */
export function describeLighting(lighting: RouteLighting): string {
  const lit = Math.round(lighting.lit_share * 100)
  const unlit = Math.round(lighting.unlit_share * 100)
  const unknown = Math.round(lighting.unknown_share * 100)
  if (unknown >= 90) return "Almost none of this route has lighting mapped in OpenStreetMap, so I can't tell whether it's lit"
  const parts = [`About ${lit}% on streets mapped as lit`]
  if (unlit >= 5) parts.push(`${unlit}% mapped as unlit`)
  if (unknown >= 5) parts.push(`${unknown}% with no lighting data`)
  return parts.join(', ')
}

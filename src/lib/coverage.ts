import path from 'node:path'
import { gridCell, gridLoader, gridValue, type CellGrid } from './cell-grid'

/** Human name of the area the routing graph covers, for messages like "the map covers Indiana". */
export function coverageLabel(): string {
  if (process.env.COVERAGE_LABEL) return process.env.COVERAGE_LABEL
  const file = process.env.OSM_FILE
  if (!file) return 'Indiana'
  return path
    .basename(file)
    .replace(/(-latest)?\.osm\.pbf$/, '')
    .split(/[-_+]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/** Nodes of the OSM extract per ~5 km cell (capped at 1000). */
export type CoverageGrid = CellGrid

/**
 * A cell with fewer nodes than this holds only bits of ways that cross the region's edge
 * (the Indiana extract has ~500 in Chicago's Loop); a rural cell inside has hundreds or more.
 */
const MIN_COVERED_NODES = 100

const COVERAGE_FILE = process.env.COVERAGE_FILE || path.join(process.cwd(), 'data', 'coverage.json')

export const loadCoverage = gridLoader<CoverageGrid>(COVERAGE_FILE, 'early out-of-coverage checks are')

/**
 * Whether a point is inside the region the routing graph was built from. A neighbouring
 * cell with data is enough, so starts near the edge are left for the engine to judge.
 * Null when the coverage file hasn't been built.
 */
export async function isCovered(lat: number, lng: number): Promise<boolean | null> {
  const grid = await loadCoverage()
  if (!grid) return null
  return isCoveredBy(grid, lat, lng)
}

export function isCoveredBy(grid: CoverageGrid, lat: number, lng: number): boolean {
  const [row, col] = gridCell(grid, lat, lng)
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) if (gridValue(grid, row + dr, col + dc) >= MIN_COVERED_NODES) return true
  }
  return false
}

/** What to tell the runner about a start (or destination) outside the map. */
export function outsideCoverageMessage(what = 'That start'): string {
  const region = coverageLabel()
  return `${what} is outside the area I have maps for. Routes only work in ${region} — try an address or park inside ${region}.`
}

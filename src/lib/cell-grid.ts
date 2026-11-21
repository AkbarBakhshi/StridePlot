import { readFile } from 'node:fs/promises'

/**
 * A lat/lng cell grid written by `scripts/extract-osm-data.mts`: per row, runs of
 * [startCol, endCol, value]. Used for tree cover, street lighting and coverage.
 */
export interface CellGrid {
  cell_lat: number
  cell_lng: number
  rows: Record<string, number[]>
}

/** The value of one cell, 0 when nothing was written there. */
export function gridValue(grid: CellGrid, row: number, col: number): number {
  const runs = grid.rows[row]
  if (!runs) return 0
  let lo = 0
  let hi = runs.length / 3 - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (col < runs[mid * 3]) hi = mid - 1
    else if (col > runs[mid * 3 + 1]) lo = mid + 1
    else return runs[mid * 3 + 2]
  }
  return 0
}

export function gridCell(grid: CellGrid, lat: number, lng: number): [number, number] {
  return [Math.floor(lat / grid.cell_lat), Math.floor(lng / grid.cell_lng)]
}

/** Reads a grid file once; null (with a warning naming `feature`) when it hasn't been built. */
export function gridLoader<T extends CellGrid>(file: string, feature: string): () => Promise<T | null> {
  let loaded: Promise<T | null> | null = null
  return () => {
    // data/ ships with the API routes through outputFileTracingIncludes in next.config.ts.
    loaded ??= readFile(/*turbopackIgnore: true*/ file, 'utf8')
      .then((text) => JSON.parse(text) as T)
      .catch(() => {
        console.warn(`[data] ${file} not found; ${feature} disabled. Run \`npm run extract-osm-data\`.`)
        return null
      })
    return loaded
  }
}

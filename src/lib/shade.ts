import path from 'node:path'
import { gridLoader, gridValue, type CellGrid } from './cell-grid'
import { gridRectangles } from './grid-areas'

/** Cell values: 2 = woods/forest, 1 = park/tree row. */
export type ShadeGrid = CellGrid

const SHADE_FILE = process.env.SHADE_FILE || path.join(process.cwd(), 'data', 'shade-grid.json')
/** Cells merged into one rectangle for the routing engine (~330 m). */
const AREA_BLOCK_CELLS = 3

/** Tree cover grid built by `npm run extract-osm-data`; null when it hasn't been built. */
export const loadShadeGrid = gridLoader<ShadeGrid>(SHADE_FILE, 'shade preferences are')

const cellValue = gridValue

/** 1 under woods, 0.5 in parks and along tree rows, 0 elsewhere. */
export function shadeAt(shade: ShadeGrid, lat: number, lng: number): number {
  const value = cellValue(shade, Math.floor(lat / shade.cell_lat), Math.floor(lng / shade.cell_lng))
  return value >= 2 ? 1 : value === 1 ? 0.5 : 0
}

/** Distance-weighted shade over a route of [lat, lng] points, 0–1. */
export function routeShadeShare(shade: ShadeGrid, coordinates: [number, number][]): number {
  let shaded = 0
  let total = 0
  for (let i = 1; i < coordinates.length; i++) {
    const [lat1, lng1] = coordinates[i - 1]
    const [lat2, lng2] = coordinates[i]
    const length = Math.hypot(lat2 - lat1, (lng2 - lng1) * Math.cos((lat1 * Math.PI) / 180))
    shaded += length * shadeAt(shade, (lat1 + lat2) / 2, (lng1 + lng2) / 2)
    total += length
  }
  return total > 0 ? shaded / total : 0
}

/** Shaded ground near a point as a few ~330 m rectangles the routing engine can prefer. */
export function shadeAreas(
  shade: ShadeGrid,
  center: { lat: number; lng: number },
  radiusMeters: number,
  maxPolygons: number
): GeoJSON.Polygon[] {
  return gridRectangles({
    cellLat: shade.cell_lat,
    cellLng: shade.cell_lng,
    cellWeight: (row, col) => {
      const value = cellValue(shade, row, col)
      return value >= 2 ? 1 : value === 1 ? 0.5 : 0
    },
    center,
    radiusMeters,
    blockCells: AREA_BLOCK_CELLS,
    threshold: 1 / 3,
    maxPolygons,
  })
}

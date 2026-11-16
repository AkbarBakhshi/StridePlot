import { describe, expect, it } from 'vitest'
import { gridRectangles } from '@/lib/grid-areas'

const CELL = 0.001
const options = {
  cellLat: CELL,
  cellLng: CELL,
  center: { lat: 40, lng: -86 },
  radiusMeters: 3000,
  blockCells: 2,
  threshold: 0.5,
  maxPolygons: 10,
}

/** Cells inside [rowFrom, rowTo] × [colFrom, colTo], in absolute grid indices around the center. */
const box = (rowFrom: number, rowTo: number, colFrom: number, colTo: number) => (row: number, col: number) =>
  row >= rowFrom && row <= rowTo && col >= colFrom && col <= colTo ? 1 : 0

describe('gridRectangles', () => {
  it('merges a filled block of cells into one rectangle', () => {
    const rows = [40_000, 40_007] // 40.000°–40.008°
    const cols = [-86_004, -85_997]
    const polygons = gridRectangles({ ...options, cellWeight: box(rows[0], rows[1], cols[0], cols[1]) })
    expect(polygons).toHaveLength(1)
    const [[west, south], , [east, north]] = polygons[0].coordinates[0]
    expect(south).toBeCloseTo(40.0, 6)
    expect(north).toBeCloseTo(40.008, 6)
    expect(west).toBeCloseTo(-86.004, 6)
    expect(east).toBeCloseTo(-85.996, 6)
  })

  it('ignores blocks below the threshold and caps the polygon count', () => {
    expect(gridRectangles({ ...options, cellWeight: () => 0.2 })).toEqual([])
    const checkerboard = (row: number, col: number) => (Math.floor(row / 2) + Math.floor(col / 2)) % 2 === 0 ? 1 : 0
    expect(gridRectangles({ ...options, cellWeight: checkerboard, maxPolygons: 5 })).toHaveLength(5)
  })
})

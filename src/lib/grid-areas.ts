/**
 * Turn a cell grid (tree cover, places already run) into a few rectangles that a
 * GraphHopper custom model can use as areas. Cells are grouped into blocks; a block
 * counts when its cells' weights reach `threshold` of the block. Runs of counted blocks
 * that repeat on consecutive rows merge into one rectangle, and the largest are kept.
 */
export function gridRectangles(options: {
  cellLat: number
  cellLng: number
  /** Weight of a cell, 0–1. */
  cellWeight: (row: number, col: number) => number
  center: { lat: number; lng: number }
  radiusMeters: number
  blockCells: number
  threshold: number
  maxPolygons: number
}): GeoJSON.Polygon[] {
  const { cellLat, cellLng, cellWeight, center, radiusMeters, blockCells, threshold, maxPolygons } = options
  const blockLat = cellLat * blockCells
  const blockLng = cellLng * blockCells
  const radiusLat = radiusMeters / 111_320
  const radiusLng = radiusLat / Math.cos((center.lat * Math.PI) / 180)
  const rowFrom = Math.floor((center.lat - radiusLat) / blockLat)
  const rowTo = Math.floor((center.lat + radiusLat) / blockLat)
  const colFrom = Math.floor((center.lng - radiusLng) / blockLng)
  const colTo = Math.floor((center.lng + radiusLng) / blockLng)

  const blockCounts = (blockRow: number, blockCol: number) => {
    let weight = 0
    for (let r = 0; r < blockCells; r++) {
      for (let c = 0; c < blockCells; c++) weight += cellWeight(blockRow * blockCells + r, blockCol * blockCells + c)
    }
    return weight >= blockCells * blockCells * threshold
  }

  type Rect = { rowFrom: number; rowTo: number; colFrom: number; colTo: number }
  const open = new Map<string, Rect>()
  const rects: Rect[] = []
  for (let row = rowFrom; row <= rowTo; row++) {
    const runs: Array<[number, number]> = []
    for (let col = colFrom; col <= colTo; col++) {
      if (!blockCounts(row, col)) continue
      const last = runs[runs.length - 1]
      if (last && last[1] === col - 1) last[1] = col
      else runs.push([col, col])
    }
    const stillOpen = new Set<string>()
    for (const [start, end] of runs) {
      const key = `${start}:${end}`
      const rect = open.get(key)
      if (rect) rect.rowTo = row
      else {
        const created = { rowFrom: row, rowTo: row, colFrom: start, colTo: end }
        open.set(key, created)
        rects.push(created)
      }
      stillOpen.add(key)
    }
    for (const key of [...open.keys()]) if (!stillOpen.has(key)) open.delete(key)
  }

  const area = (rect: Rect) => (rect.rowTo - rect.rowFrom + 1) * (rect.colTo - rect.colFrom + 1)
  return rects
    .sort((a, b) => area(b) - area(a))
    .slice(0, maxPolygons)
    .map((rect) => {
      const south = rect.rowFrom * blockLat
      const north = (rect.rowTo + 1) * blockLat
      const west = rect.colFrom * blockLng
      const east = (rect.colTo + 1) * blockLng
      return {
        type: 'Polygon' as const,
        coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
      }
    })
}

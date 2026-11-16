/**
 * Where the runner has already run, as a set of ~40 m grid cells. Built in the browser
 * from GPX files and finished routes; only cells near a run's start go to the server.
 */

/** ~40 m at mid-US latitudes. */
export const FAMILIAR_CELL_LAT = 0.00036
export const FAMILIAR_CELL_LNG = 0.00047
/** Keeps the history comfortably inside localStorage (~1.5 MB). */
export const MAX_FAMILIAR_CELLS = 150_000
const DENSIFY_METERS = 15
const METERS_PER_DEGREE = 111_320

export type CellKey = string

export function cellKey(row: number, col: number): CellKey {
  return `${row},${col}`
}

function cellOf(lat: number, lng: number): [number, number] {
  return [Math.floor(lat / FAMILIAR_CELL_LAT), Math.floor(lng / FAMILIAR_CELL_LNG)]
}

/** Track and route points from a GPX file, one [lat, lng] line per track segment or route. */
export function parseGpx(text: string): [number, number][][] {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) return []
  const lines: [number, number][][] = []
  const groups = [...doc.getElementsByTagName('trkseg'), ...doc.getElementsByTagName('rte')]
  for (const group of groups) {
    const points = [...group.getElementsByTagName('trkpt'), ...group.getElementsByTagName('rtept')]
      .map((pt) => [Number(pt.getAttribute('lat')), Number(pt.getAttribute('lon'))] as [number, number])
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng))
    if (points.length > 1) lines.push(points)
  }
  return lines
}

/**
 * Mark every cell a [lat, lng] line passes through, plus its four neighbours so GPS
 * drift and the other side of the road still count as familiar.
 */
export function addLinesToCells(lines: [number, number][][], cells: Set<CellKey>): void {
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [lat1, lng1] = line[i - 1]
      const [lat2, lng2] = line[i]
      const meters = Math.hypot(
        (lat2 - lat1) * METERS_PER_DEGREE,
        (lng2 - lng1) * METERS_PER_DEGREE * Math.cos((lat1 * Math.PI) / 180)
      )
      const steps = Math.max(1, Math.ceil(meters / DENSIFY_METERS))
      for (let s = 0; s <= steps; s++) {
        const [row, col] = cellOf(lat1 + ((lat2 - lat1) * s) / steps, lng1 + ((lng2 - lng1) * s) / steps)
        cells.add(cellKey(row, col))
        cells.add(cellKey(row + 1, col))
        cells.add(cellKey(row - 1, col))
        cells.add(cellKey(row, col + 1))
        cells.add(cellKey(row, col - 1))
      }
    }
  }
}

/** Cells within `radiusMeters` of a point, as [row, col] pairs for the request. */
export function cellsNear(
  cells: Iterable<CellKey>,
  center: { lat: number; lng: number },
  radiusMeters: number
): [number, number][] {
  const [centerRow, centerCol] = cellOf(center.lat, center.lng)
  const rowReach = radiusMeters / (FAMILIAR_CELL_LAT * METERS_PER_DEGREE)
  const colReach = radiusMeters / (FAMILIAR_CELL_LNG * METERS_PER_DEGREE * Math.cos((center.lat * Math.PI) / 180))
  const near: [number, number][] = []
  for (const key of cells) {
    const [row, col] = key.split(',').map(Number)
    if (((row - centerRow) / rowReach) ** 2 + ((col - centerCol) / colReach) ** 2 <= 1) near.push([row, col])
  }
  return near
}

/** Share of a [lat, lng] route that runs through familiar cells, 0–1. */
export function familiarShare(coordinates: [number, number][], cells: Set<CellKey>): number {
  let familiar = 0
  let total = 0
  for (let i = 1; i < coordinates.length; i++) {
    const [lat1, lng1] = coordinates[i - 1]
    const [lat2, lng2] = coordinates[i]
    const length = Math.hypot(lat2 - lat1, (lng2 - lng1) * Math.cos((lat1 * Math.PI) / 180))
    const [row, col] = cellOf((lat1 + lat2) / 2, (lng1 + lng2) / 2)
    if (cells.has(cellKey(row, col))) familiar += length
    total += length
  }
  return total > 0 ? familiar / total : 0
}

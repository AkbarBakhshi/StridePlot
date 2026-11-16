/** ~40 m at mid-US latitudes: wide enough that both sidewalks of a road share a cell. */
const CELL_LAT = 0.00036
const CELL_LNG = 0.00047
const SAMPLE_METERS = 20
const METERS_PER_DEGREE = 111_320

/** Two options sharing this much of their ground read as the same route to a runner. */
export const SAME_ROUTE_SHARE = 0.6

/** The ground a route of [lat, lng] points covers, as grid cells. Direction is ignored. */
export function routeCells(coordinates: [number, number][]): Set<string> {
  const cells = new Set<string>()
  const add = (lat: number, lng: number) => cells.add(`${Math.floor(lat / CELL_LAT)},${Math.floor(lng / CELL_LNG)}`)
  if (coordinates.length > 0) add(coordinates[0][0], coordinates[0][1])
  for (let i = 1; i < coordinates.length; i++) {
    const [lat1, lng1] = coordinates[i - 1]
    const [lat2, lng2] = coordinates[i]
    const meters = Math.hypot(
      (lat2 - lat1) * METERS_PER_DEGREE,
      (lng2 - lng1) * METERS_PER_DEGREE * Math.cos((lat1 * Math.PI) / 180)
    )
    // Sample along long straight edges so two routes on one road match whatever their vertices.
    const steps = Math.max(1, Math.ceil(meters / SAMPLE_METERS))
    for (let s = 1; s <= steps; s++) add(lat1 + ((lat2 - lat1) * s) / steps, lng1 + ((lng2 - lng1) * s) / steps)
  }
  return cells
}

/** Share of the combined ground two routes have in common: 0 = disjoint, 1 = the same route. */
export function sharedGround(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  let common = 0
  for (const cell of small) if (large.has(cell)) common++
  return common / (a.size + b.size - common)
}

/**
 * The first `max` of `ranked` (best first) that are each a different route from those
 * already picked. The best is always kept; a near-copy of an earlier pick is skipped.
 */
export function pickDistinct<T>(
  ranked: T[],
  coordinatesOf: (item: T) => [number, number][],
  max: number,
  sameRouteShare = SAME_ROUTE_SHARE
): T[] {
  const picked: Array<{ item: T; cells: Set<string> }> = []
  for (const item of ranked) {
    if (picked.length >= max) break
    const cells = routeCells(coordinatesOf(item))
    if (picked.some((other) => sharedGround(cells, other.cells) >= sameRouteShare)) continue
    picked.push({ item, cells })
  }
  return picked.map(({ item }) => item)
}

import type { RouteResult } from '../routing/valhalla-client'

/**
 * Measure what fraction of a route's path is traversed in both directions —
 * an indicator of out-and-back sections rather than a true loop.
 *
 * Algorithm:
 * 1. Collect all coordinates from every segment in order.
 * 2. Quantize each coordinate to a ~30m grid so nearby points on the same
 *    road collapse to the same cell.
 * 3. Build the complete set of directed edge keys (cellA → cellB).
 * 4. For each edge, check whether the reverse (cellB → cellA) also exists.
 * 5. Return the ratio of backtracked edges to total edges.
 *
 * Returns 0 for a perfect loop, 1 for a pure out-and-back.
 */
export function measureBacktrackRatio(route: RouteResult): number {
  const allCoords: [number, number][] = []
  for (const seg of route.segments) {
    allCoords.push(...seg.coordinates)
  }
  if (allCoords.length < 4) return 0

  // ~30 m grid at mid-US latitudes (0.00027° ≈ 30 m)
  const GRID = 0.00027
  const q = (v: number) => Math.round(v / GRID)
  const key = ([lat, lng]: [number, number]) => `${q(lat)},${q(lng)}`

  // Build set of all directed edge keys present in the route
  const edgeSet = new Set<string>()
  for (let i = 0; i < allCoords.length - 1; i++) {
    const a = key(allCoords[i])
    const b = key(allCoords[i + 1])
    if (a !== b) edgeSet.add(`${a}|${b}`)
  }

  let total = 0
  let backtracked = 0
  for (let i = 0; i < allCoords.length - 1; i++) {
    const a = key(allCoords[i])
    const b = key(allCoords[i + 1])
    if (a === b) continue
    total++
    if (edgeSet.has(`${b}|${a}`)) backtracked++
  }

  return total > 0 ? backtracked / total : 0
}

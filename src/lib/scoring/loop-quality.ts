import type { RouteResult } from '../routing/route-result'

/** Overlap whose first pass is in the first STEM_FRACTION of the route and whose
 *  second pass is in the last STEM_FRACTION counts as a shared start/end stem. */
const STEM_FRACTION = 0.2
/** Stem overlap is far less objectionable than mid-route retracing; this is its relative cost. */
const STEM_OVERLAP_WEIGHT = 0.25

export interface OverlapAnalysis {
  /** Fraction of the path traversed in both directions anywhere (0 = perfect loop, 1 = pure out-and-back). */
  total_ratio: number
  /** Retracing shared between the start and the end of the route (a "lollipop" stem). */
  stem_ratio: number
  /** Retracing anywhere else — spurs, dead ends, doubling back mid-run. */
  mid_ratio: number
  /** Retracing on the way to and from a stop the runner asked for (a fountain down a park path). */
  detour_ratio: number
  /** Where the mid-route retracing is, as [lat, lng] points about 45 m apart. */
  mid_points: [number, number][]
}

/** Retracing this close to a requested stop is the detour to reach it, not doubling back. */
const DETOUR_RADIUS_METERS = 400
/** The route is compared with itself at points this far apart. */
const SAMPLE_METERS = 15
/**
 * Two passes this close together are the same road to a runner: the far sidewalk of a
 * four-lane road, or a sidepath beside it. Streets a block apart are well outside it.
 */
const SAME_ROAD_METERS = 45
/** Passes closer together along the route than this are a corner or a hairpin, not a return. */
const MIN_SEPARATION_METERS = 150
/** Headings at least this far apart count as the opposite direction. */
const OPPOSITE_DEGREES = 120
const METERS_PER_DEGREE = 111_320
/** Every third retraced sample (~45 m) is enough to say where the retracing is. */
const MID_POINT_EVERY = 3

interface Sample {
  x: number
  y: number
  /** Meters from the start. */
  position: number
  heading: number
}

/**
 * Measure which parts of a route are run in both directions, and where.
 *
 * The route is sampled every few metres. A sample is retraced when another part of the
 * route passes within SAME_ROAD_METERS of it heading the opposite way — the same path, or
 * the other side of the same road. Each retraced sample is classified by where its two
 * passes happen: one near the start and one near the end is a stem, which keeps the two
 * passes as far apart in the run as possible. Otherwise it is mid-route.
 */
export function analyzeOverlap(
  route: RouteResult,
  detourPoints: Array<{ lat: number; lng: number }> = []
): OverlapAnalysis {
  const none: OverlapAnalysis = { total_ratio: 0, stem_ratio: 0, mid_ratio: 0, detour_ratio: 0, mid_points: [] }
  const coords: [number, number][] = []
  for (const seg of route.segments) coords.push(...seg.coordinates)
  if (coords.length < 4) return none

  const metersPerLng = METERS_PER_DEGREE * Math.cos((coords[0][0] * Math.PI) / 180)
  const project = ([lat, lng]: [number, number]) => ({ x: lng * metersPerLng, y: lat * METERS_PER_DEGREE })

  const samples: Sample[] = []
  let travelled = 0
  for (let i = 0; i < coords.length - 1; i++) {
    const a = project(coords[i])
    const b = project(coords[i + 1])
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length === 0) continue
    const heading = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI
    // Samples sit at fixed distances along the whole route, not per edge.
    let offset = Math.ceil(travelled / SAMPLE_METERS) * SAMPLE_METERS - travelled
    for (; offset < length; offset += SAMPLE_METERS) {
      const t = offset / length
      samples.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, position: travelled + offset, heading })
    }
    travelled += length
  }
  if (samples.length === 0 || travelled === 0) return none

  const cellOf = (value: number) => Math.floor(value / SAME_ROAD_METERS)
  const grid = new Map<string, Sample[]>()
  for (const sample of samples) {
    const key = `${cellOf(sample.x)},${cellOf(sample.y)}`
    const cell = grid.get(key)
    if (cell) cell.push(sample)
    else grid.set(key, [sample])
  }

  const detours = detourPoints.map((p) => project([p.lat, p.lng]))
  let stem = 0
  let mid = 0
  let detour = 0
  const midPoints: [number, number][] = []
  for (const sample of samples) {
    let retraced = false
    let isStem = false
    const cx = cellOf(sample.x)
    const cy = cellOf(sample.y)
    for (let dx = -1; dx <= 1 && !isStem; dx++) {
      for (let dy = -1; dy <= 1 && !isStem; dy++) {
        for (const other of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (Math.abs(other.position - sample.position) < MIN_SEPARATION_METERS) continue
          if (Math.hypot(other.x - sample.x, other.y - sample.y) > SAME_ROAD_METERS) continue
          const turn = Math.abs(((other.heading - sample.heading + 540) % 360) - 180)
          if (turn < OPPOSITE_DEGREES) continue
          retraced = true
          const first = Math.min(sample.position, other.position) / travelled
          const second = Math.max(sample.position, other.position) / travelled
          if (first <= STEM_FRACTION && second >= 1 - STEM_FRACTION) {
            isStem = true
            break
          }
        }
      }
    }
    if (!retraced) continue
    if (isStem) stem++
    else if (detours.some((p) => Math.hypot(p.x - sample.x, p.y - sample.y) <= DETOUR_RADIUS_METERS)) detour++
    else {
      if (mid % MID_POINT_EVERY === 0) midPoints.push([sample.y / METERS_PER_DEGREE, sample.x / metersPerLng])
      mid++
    }
  }

  return {
    total_ratio: (stem + mid + detour) / samples.length,
    stem_ratio: stem / samples.length,
    mid_ratio: mid / samples.length,
    detour_ratio: detour / samples.length,
    mid_points: midPoints,
  }
}

/**
 * Share of route A's mid-route retracing that route B also retraces (within SAME_ROAD_METERS).
 * When most candidates from a start retrace the same stretch, the network leaves no other
 * way through (one bridge, one underpass), and that retracing isn't the route's fault.
 */
export function sharedRetracing(a: OverlapAnalysis, b: OverlapAnalysis): number {
  if (a.mid_points.length === 0 || b.mid_points.length === 0) return 0
  const [lat0] = a.mid_points[0]
  const metersPerLng = METERS_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180)
  const near = (p: [number, number], q: [number, number]) =>
    Math.hypot((p[0] - q[0]) * METERS_PER_DEGREE, (p[1] - q[1]) * metersPerLng) <= SAME_ROAD_METERS
  const shared = a.mid_points.filter((p) => b.mid_points.some((q) => near(p, q))).length
  return shared / a.mid_points.length
}

/** Single ranking number: mid-route retracing at full weight, stems and requested detours discounted. */
export function overlapCost(analysis: OverlapAnalysis): number {
  return analysis.mid_ratio + (analysis.stem_ratio + analysis.detour_ratio) * STEM_OVERLAP_WEIGHT
}

/** Overlap cost for a route; 0 for a perfect loop. See `analyzeOverlap`. */
export function measureBacktrackRatio(
  route: RouteResult,
  detourPoints?: Array<{ lat: number; lng: number }>
): number {
  return overlapCost(analyzeOverlap(route, detourPoints))
}

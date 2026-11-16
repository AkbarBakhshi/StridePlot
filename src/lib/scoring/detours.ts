import type { RouteResult } from '../routing/route-result'
import type { SurfaceType } from '../types'

const METERS_PER_DEGREE = 111_320
const METERS_PER_MILE = 1609.344

/** Longer excursions than this are part of the route, not a detour off it. */
const MAX_DETOUR_METERS = 800
/** …and so is anything that is a large share of a short route. */
const MAX_DETOUR_SHARE = 0.2
/** A detour runs at least this many times the stretch it skips. Going round a corner is 1.4. */
const MIN_DETOUR_RATIO = 2.5
/** Smaller wiggles (a crossing, a traffic island) aren't worth another routing request. */
const MIN_EXTRA_METERS = 40
/** A via point this close is the reason the route went there. */
const WAYPOINT_METERS = 30
/** Left off each end of the reported line, so blocking it doesn't block the road it leaves. */
const TRIM_METERS = 30
/** A greenway or trail that meanders is the run, not a detour from it. */
const PATH_SURFACES = new Set<SurfaceType>(['trail', 'greenway'])
const MOSTLY = 0.5

export interface Detour {
  /** Indices into the route's flattened segment coordinates. */
  from_index: number
  to_index: number
  /** The excursion as a [lng, lat] line, trimmed at both ends. */
  line: [number, number][]
  /** The whole excursion, end to end, as a [lng, lat] line. */
  full_line: [number, number][]
  /** Leaves a main road for side streets and comes back to it. */
  off_main_road: boolean
  /** How much further the excursion is than the stretch it skips. */
  extra_miles: number
  /** Straight-line distance between where it leaves the route and where it rejoins; ~0 for a spur. */
  rejoin_meters: number
}

/**
 * A route's points in order as [lat, lng], with the point shared by consecutive segments
 * (and any other immediate repeat) kept once. Detour indices refer to this list.
 */
export function routePoints(route: RouteResult): [number, number][] {
  const points: [number, number][] = []
  for (const segment of route.segments) {
    for (const coord of segment.coordinates) {
      const last = points[points.length - 1]
      if (last && last[0] === coord[0] && last[1] === coord[1]) continue
      points.push(coord)
    }
  }
  return points
}

/**
 * Places where a route leaves a road and rejoins it a little further on — down one street
 * and back up the next, or into a driveway and out again. Routing engines produce these when
 * a short piece of a penalised road costs more than a long way round it; to a runner they
 * are pointless.
 *
 * `waypoints` ([lat, lng]) are points the route was asked to visit: going out of the way to
 * reach one is not a detour.
 */
export function findPointlessDetours(route: RouteResult, waypoints: [number, number][] = []): Detour[] {
  const points: [number, number][] = []
  /** Surface of the edge that ends at each point. */
  const surfaces: (SurfaceType | undefined)[] = []
  for (const segment of route.segments) {
    for (const coord of segment.coordinates) {
      const last = points[points.length - 1]
      if (last && last[0] === coord[0] && last[1] === coord[1]) continue
      points.push(coord)
      surfaces.push(segment.surface_type)
    }
  }
  if (points.length < 4) return []

  const metersPerLng = METERS_PER_DEGREE * Math.cos((points[0][0] * Math.PI) / 180)
  const xy = points.map(([lat, lng]) => [lng * metersPerLng, lat * METERS_PER_DEGREE] as const)
  const gap = (a: number, b: number) => Math.hypot(xy[b][0] - xy[a][0], xy[b][1] - xy[a][1])
  const along = [0]
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + gap(i - 1, i))
  const total = along[along.length - 1]
  const longest = Math.min(MAX_DETOUR_METERS, total * MAX_DETOUR_SHARE)

  const viaIndices = waypoints.flatMap(([lat, lng]) => {
    const x = lng * metersPerLng
    const y = lat * METERS_PER_DEGREE
    return xy.flatMap(([px, py], i) => (Math.hypot(px - x, py - y) <= WAYPOINT_METERS ? [i] : []))
  })

  const found: Array<{ from: number; to: number; score: number; extra: number }> = []
  for (let from = 0; from < points.length - 2; from++) {
    let best: { to: number; score: number; extra: number } | null = null
    for (let to = from + 2; to < points.length && along[to] - along[from] <= longest; to++) {
      const run = along[to] - along[from]
      const skipped = gap(from, to)
      if (run - skipped < MIN_EXTRA_METERS || run < MIN_DETOUR_RATIO * skipped) continue
      // Hugs the excursion: road run before or after it adds to both and lowers the score.
      const score = run - MIN_DETOUR_RATIO * skipped
      if (!best || score > best.score) best = { to, score, extra: run - skipped }
    }
    if (best) found.push({ from, ...best })
  }

  const detours: Detour[] = []
  const taken: Array<[number, number]> = []
  for (const candidate of found.sort((a, b) => b.score - a.score)) {
    const { from, to } = candidate
    if (taken.some(([a, b]) => from < b && to > a)) continue
    if (viaIndices.some((i) => i >= from && i <= to)) continue
    let onPaths = 0
    for (let i = from + 1; i <= to; i++) {
      if (PATH_SURFACES.has(surfaces[i] as SurfaceType)) onPaths += along[i] - along[i - 1]
    }
    const run = along[to] - along[from]
    if (onPaths / run >= MOSTLY) continue

    taken.push([from, to])
    const trim = Math.min(TRIM_METERS, run / 4)
    const line: [number, number][] = []
    for (let i = from; i <= to; i++) {
      if (along[i] - along[from] < trim || along[to] - along[i] < trim) continue
      line.push([points[i][1], points[i][0]])
    }
    // A short stub can lose every vertex to the trim; its far end is what matters.
    if (line.length < 2) {
      const tip = from + Math.floor((to - from) / 2)
      line.length = 0
      line.push([points[tip][1], points[tip][0]], [points[Math.min(tip + 1, to)][1], points[Math.min(tip + 1, to)][0]])
    }
    let onMainRoad = 0
    for (let i = from + 1; i <= to; i++) {
      if (surfaces[i] === 'primary_road') onMainRoad += along[i] - along[i - 1]
    }
    detours.push({
      from_index: from,
      to_index: to,
      line,
      full_line: points.slice(from, to + 1).map(([lat, lng]) => [lng, lat]),
      // The edges into and out of the excursion are the road it left.
      off_main_road:
        surfaces[from] === 'primary_road' && surfaces[to + 1] === 'primary_road' && onMainRoad / run < 0.2,
      extra_miles: candidate.extra / METERS_PER_MILE,
      rejoin_meters: gap(from, to),
    })
  }
  return detours.sort((a, b) => a.from_index - b.from_index)
}

/** Total extra distance a route's detours add. */
export function detourMiles(detours: Detour[]): number {
  return detours.reduce((sum, detour) => sum + detour.extra_miles, 0)
}

import type { RoutePoi, RouteStops } from './types'
import { formatDistance, type DistanceUnit } from './units'

const STOP_TYPES = new Set<RoutePoi['type']>(['traffic_signal', 'crossing', 'railway_crossing'])

export function summarizeStops(pois: RoutePoi[], totalMiles: number): RouteStops {
  const stops = pois.filter((p) => STOP_TYPES.has(p.type)).sort((a, b) => a.mile - b.mile)
  const boundaries = [0, ...stops.map((s) => s.mile), totalMiles]
  let longest = 0
  for (let i = 1; i < boundaries.length; i++) {
    longest = Math.max(longest, boundaries[i] - boundaries[i - 1])
  }

  return {
    traffic_signals: stops.filter((s) => s.type === 'traffic_signal').length,
    crossings: stops.filter((s) => s.type === 'crossing').length,
    railway_crossings: stops.filter((s) => s.type === 'railway_crossing').length,
    longest_uninterrupted_miles: Math.round(longest * 100) / 100,
  }
}

/** Ranking cost: a traffic light usually means waiting, an unsignalled crossing usually doesn't. */
export function stopCost(stops: RouteStops): number {
  return stops.traffic_signals * 3 + stops.railway_crossings * 2 + stops.crossings
}

export function describeStops(stops: RouteStops, unit: DistanceUnit = 'mi'): string {
  const parts = [
    `${stops.traffic_signals} traffic light${stops.traffic_signals === 1 ? '' : 's'}`,
    `${stops.crossings} road crossing${stops.crossings === 1 ? '' : 's'}`,
  ]
  if (stops.railway_crossings > 0) {
    parts.push(`${stops.railway_crossings} railway crossing${stops.railway_crossings === 1 ? '' : 's'}`)
  }
  return `${parts.join(', ')}; longest stop-free stretch ${formatDistance(stops.longest_uninterrupted_miles, unit)}`
}

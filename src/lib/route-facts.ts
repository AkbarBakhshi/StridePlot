import type { LiveRoute, RouteFacts } from './types'

const MAX_ROAD_NAMES = 8
const MAX_WARNINGS = 4

export function buildRouteFacts(route: LiveRoute, startName: string | null): RouteFacts {
  const milesByName = new Map<string, number>()
  for (const feature of route.geojson.features) {
    const name = feature.properties?.name
    if (typeof name !== 'string' || !name || name === 'Unnamed') continue
    const distance = typeof feature.properties?.distance === 'number' ? feature.properties.distance : 0
    milesByName.set(name, (milesByName.get(name) ?? 0) + distance)
  }

  const surfacePercent: Record<string, number> = {}
  for (const [surface, { percent }] of Object.entries(route.surface_breakdown)) {
    if (percent > 0) surfacePercent[surface] = percent
  }

  return {
    start_name: startName,
    distance_miles: route.distance_miles,
    estimated_minutes: route.estimated_minutes,
    elevation_gain_ft: route.elevation_gain_ft,
    surface_percent: surfacePercent,
    road_names: [...milesByName.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_ROAD_NAMES)
      .map(([name]) => name),
    warnings: [...(route.score?.failures ?? []), ...(route.score?.warnings ?? [])].slice(0, MAX_WARNINGS),
    highlights: route.highlights,
  }
}

export function formatRouteFacts(facts: RouteFacts): string {
  const surfaces = Object.entries(facts.surface_percent)
    .sort((a, b) => b[1] - a[1])
    .map(([surface, percent]) => `${percent}% ${surface}`)
    .join(', ')

  const parts = [
    facts.start_name ? `start: ${facts.start_name}` : null,
    `distance: ${facts.distance_miles.toFixed(2)} mi`,
    `est. time: ${facts.estimated_minutes} min`,
    `elevation gain: ${facts.elevation_gain_ft} ft`,
    surfaces ? `surfaces (estimated): ${surfaces}` : null,
    facts.road_names.length > 0 ? `named roads/trails: ${facts.road_names.join(', ')}` : 'named roads/trails: none recorded',
    facts.warnings.length > 0 ? `warnings: ${facts.warnings.join('; ')}` : null,
    ...(facts.highlights ?? []),
  ]

  return parts.filter(Boolean).join(' | ')
}

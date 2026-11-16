import type { LiveRoute } from './types'

interface Trait {
  label: string
  /** Higher is more of the trait. */
  value: (route: LiveRoute) => number
  /** The best has to beat the runner-up by this much to be worth saying. */
  margin: number
}

const percent = (route: LiveRoute, surfaces: string[]) =>
  surfaces.reduce((sum, surface) => sum + (route.surface_breakdown[surface]?.percent ?? 0), 0)

const TRAITS: Trait[] = [
  { label: 'most paths', value: (r) => percent(r, ['greenway', 'trail']), margin: 10 },
  { label: 'fewest lights', value: (r) => -(r.stops?.traffic_signals ?? 0), margin: 1 },
  { label: 'quietest streets', value: (r) => -percent(r, ['primary_road', 'highway']), margin: 5 },
  { label: 'flattest', value: (r) => -r.elevation_gain_ft, margin: 30 },
  { label: 'hilliest', value: (r) => r.elevation_gain_ft, margin: 30 },
  { label: 'most water', value: (r) => r.pois?.filter((p) => p.type === 'water').length ?? 0, margin: 1 },
  { label: 'longest', value: (r) => r.distance_miles, margin: 0.3 },
  { label: 'shortest', value: (r) => -r.distance_miles, margin: 0.3 },
]

/**
 * One short label per option saying how it differs from the others ("most paths",
 * "fewest lights"), or null where nothing sets it apart. Each label is used once.
 */
export function optionTraits(options: LiveRoute[]): (string | null)[] {
  const labels: (string | null)[] = options.map(() => null)
  if (options.length < 2) return labels
  for (const trait of TRAITS) {
    const values = options.map(trait.value)
    const best = Math.max(...values)
    const winners = values.flatMap((value, i) => (value === best ? [i] : []))
    if (winners.length !== 1 || labels[winners[0]] != null) continue
    const runnerUp = Math.max(...values.filter((_, i) => i !== winners[0]))
    if (best - runnerUp >= trait.margin) labels[winners[0]] = trait.label
  }
  return labels
}

import { describe, expect, it } from 'vitest'
import { pointAtDistance } from '@/lib/orchestrator/geo-utils'
import { stopChains } from '@/lib/orchestrator/graphhopper-route'
import { CARMEL } from './helpers'

const start = { lat: CARMEL[0], lng: CARMEL[1] }
const site = (deg: number, miles: number, name: string) => {
  const [lat, lng] = pointAtDistance(start.lat, start.lng, deg, miles)
  return { lat, lng, name }
}

describe('stopChains', () => {
  it('pairs separate sites whose loop fits the distance, in order around the start', () => {
    const east = site(70, 2.7, 'east')
    const southeast = site(105, 3.5, 'southeast')
    // Three toilets mapped at one park are one site, not a chain of three.
    const park = [site(88, 3.8, 'park'), site(88, 3.81, 'park 2'), site(88, 3.82, 'park 3')]
    const north = site(345, 3.3, 'north')
    const chains = stopChains(start, [east, southeast, ...park, north], 2, 14)
    expect(chains.length).toBeGreaterThan(0)
    for (const chain of chains) {
      expect(chain).toHaveLength(2)
      expect(chain.filter((s) => s.name.startsWith('park')).length).toBeLessThanOrEqual(1)
    }
    // Clockwise from the gap: east before southeast.
    const pair = chains.find((c) => c.includes(east) && c.includes(southeast))
    if (pair) expect(pair).toEqual([east, southeast])
  })

  it('drops chains far longer than the run', () => {
    expect(stopChains(start, [site(0, 6, 'a'), site(180, 6, 'b')], 2, 10)).toEqual([])
  })
})

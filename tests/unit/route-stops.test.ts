import { describe, expect, it } from 'vitest'
import { describeStops, stopCost, summarizeStops } from '@/lib/route-stops'
import type { RoutePoi } from '@/lib/types'

const poi = (type: RoutePoi['type'], mile: number): RoutePoi => ({ type, mile, lat: 0, lng: 0 })

describe('route stops', () => {
  const pois = [poi('traffic_signal', 1), poi('crossing', 1.5), poi('water', 2), poi('railway_crossing', 4)]
  const stops = summarizeStops(pois, 5)

  it('counts each kind of stop and ignores water', () => {
    expect(stops).toMatchObject({ traffic_signals: 1, crossings: 1, railway_crossings: 1 })
  })

  it('finds the longest stretch without stopping, counting start and finish', () => {
    expect(stops.longest_uninterrupted_miles).toBe(2.5)
    expect(summarizeStops([], 3).longest_uninterrupted_miles).toBe(3)
  })

  it('weights traffic lights above crossings', () => {
    expect(stopCost({ ...stops, crossings: 0, railway_crossings: 0 })).toBeGreaterThan(
      stopCost({ ...stops, traffic_signals: 0, railway_crossings: 0 })
    )
    expect(describeStops(stops)).toContain('longest stop-free stretch 2.5 mi')
  })
})

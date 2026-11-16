import { describe, expect, it } from 'vitest'
import { optionTraits } from '@/lib/route-traits'
import type { LiveRoute } from '@/lib/types'

const option = (over: Partial<LiveRoute> & { greenway?: number; lights?: number }): LiveRoute =>
  ({
    id: 'r',
    distance_miles: 5,
    estimated_minutes: 50,
    elevation_gain_ft: 100,
    elevation_loss_ft: 100,
    surface_breakdown: { greenway: { miles: 0, percent: over.greenway ?? 20 } },
    stops: { traffic_signals: over.lights ?? 3, crossings: 0, railway_crossings: 0, longest_uninterrupted_miles: 1 },
    geojson: { type: 'FeatureCollection', features: [] },
    summary: '',
    waypoints_used: [],
    bbox: [0, 0, 0, 0],
    ...over,
  }) as LiveRoute

describe('option traits', () => {
  it('labels each option by what sets it apart, once each', () => {
    expect(
      optionTraits([option({ greenway: 70 }), option({ lights: 0 }), option({ elevation_gain_ft: 40 }), option({})])
    ).toEqual(['most paths', 'fewest lights', 'flattest', null])
  })

  it('says nothing when options are alike or there is only one', () => {
    expect(optionTraits([option({}), option({})])).toEqual([null, null])
    expect(optionTraits([option({ greenway: 90 })])).toEqual([null])
  })
})

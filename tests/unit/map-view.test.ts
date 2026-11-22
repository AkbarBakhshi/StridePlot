import { describe, expect, it } from 'vitest'
import { parseMapView } from '@/lib/map-view'

describe('parseMapView', () => {
  it('reads a saved view', () => {
    expect(parseMapView('{"center":[-86.1278,39.9701],"zoom":14.5,"frameKey":"route_1|route_2"}')).toEqual({
      center: [-86.1278, 39.9701],
      zoom: 14.5,
      frameKey: 'route_1|route_2',
    })
    expect(parseMapView('{"center":[-86.1,39.9],"zoom":13}')?.frameKey).toBeNull()
  })

  it('ignores anything that is not a place on the map', () => {
    for (const raw of [null, '', 'not json', '{}', '{"center":[-86,"39"],"zoom":13}', '{"center":[-200,39],"zoom":13}', '{"center":[-86,39],"zoom":40}']) {
      expect(parseMapView(raw)).toBeNull()
    }
  })
})

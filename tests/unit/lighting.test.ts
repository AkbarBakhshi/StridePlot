import { describe, expect, it } from 'vitest'
import { describeLighting, lightingAt, litAreas, routeLighting, type LitGrid } from '@/lib/lighting'
import { walk } from './helpers'

const CELL_LAT = 0.0004
const CELL_LNG = 0.0005
const row = (lat: number) => Math.floor(lat / CELL_LAT)
const col = (lng: number) => Math.floor(lng / CELL_LNG)

/** Mid-cell, so neighbouring rows are a whole cell either side. */
const STREET_LAT = 39.9702
/** A lit street running east from -86.14 to -86.12 (~1.06 mi), and an unlit path north of it. */
const grid: LitGrid = {
  cell_lat: CELL_LAT,
  cell_lng: CELL_LNG,
  rows: {
    [row(STREET_LAT)]: [col(-86.14), col(-86.12), 2],
    [row(39.975)]: [col(-86.14), col(-86.12), 1],
  },
}

describe('street lighting (R-12)', () => {
  it('reads lit, unlit and unknown, counting a sidewalk beside a lit road as lit', () => {
    expect(lightingAt(grid, STREET_LAT, -86.13)).toBe('lit')
    expect(lightingAt(grid, STREET_LAT + CELL_LAT, -86.13)).toBe('lit')
    expect(lightingAt(grid, STREET_LAT + CELL_LAT * 3, -86.13)).toBe('unknown')
    expect(lightingAt(grid, 39.975, -86.13)).toBe('unlit')
    expect(lightingAt(grid, 39.99, -86.13)).toBe('unknown')
  })

  it('measures how much of a route is on lit streets', () => {
    // East along the lit street for ~1.06 mi, then as far again past its end.
    const route = walk([STREET_LAT, -86.14], 90, 2.1)
    const lighting = routeLighting(grid, route)
    expect(lighting.lit_share).toBeGreaterThan(0.4)
    expect(lighting.lit_share).toBeLessThan(0.65)
    expect(lighting.lit_share + lighting.unlit_share + lighting.unknown_share).toBeCloseTo(1)
  })

  it('turns lit streets near the start into areas the router can prefer', () => {
    expect(litAreas(grid, { lat: STREET_LAT, lng: -86.13 }, 2000, 10).length).toBeGreaterThan(0)
    expect(litAreas(grid, { lat: 41, lng: -86.13 }, 2000, 10)).toEqual([])
  })

  it('says when lighting is unmapped rather than calling the route unlit', () => {
    expect(describeLighting({ lit_share: 0, unlit_share: 0.02, unknown_share: 0.98 })).toMatch(/can't tell/)
    expect(describeLighting({ lit_share: 0.6, unlit_share: 0.1, unknown_share: 0.3 })).toBe(
      'About 60% on streets mapped as lit, 10% mapped as unlit, 30% with no lighting data'
    )
  })
})

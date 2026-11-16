import { describe, expect, it } from 'vitest'
import { routeShadeShare, shadeAreas, shadeAt, type ShadeGrid } from '@/lib/shade'
import { walk } from './helpers'

const CELL_LAT = 0.001
const CELL_LNG = 0.0013
const row = (lat: number) => Math.floor(lat / CELL_LAT)
const col = (lng: number) => Math.floor(lng / CELL_LNG)

/** Woods (value 2) covering rows 39.960–39.980 between two longitudes. */
function woods(west: number, east: number): ShadeGrid {
  const rows: Record<string, number[]> = {}
  for (let r = row(39.96); r <= row(39.98); r++) rows[r] = [col(west), col(east), 2]
  return { cell_lat: CELL_LAT, cell_lng: CELL_LNG, rows }
}

describe('shade', () => {
  const grid = woods(-86.14, -86.12)

  it('reads cell values as full, partial or no shade', () => {
    expect(shadeAt(grid, 39.97, -86.13)).toBe(1)
    expect(shadeAt(grid, 39.97, -86.0)).toBe(0)
    const park: ShadeGrid = { ...grid, rows: { [row(39.97)]: [col(-86.13), col(-86.13), 1] } }
    expect(shadeAt(park, 39.97, -86.13)).toBe(0.5)
  })

  it('measures the share of a route under tree cover', () => {
    const halfInWoods = walk([39.965, -86.13], 90, 1) // 1 mi east; leaves the woods after ~0.53 mi
    const share = routeShadeShare(grid, halfInWoods)
    expect(share).toBeGreaterThan(0.35)
    expect(share).toBeLessThan(0.65)
  })

  it('turns shaded ground near the start into areas the router can prefer', () => {
    const areas = shadeAreas(grid, { lat: 39.97, lng: -86.13 }, 3000, 10)
    expect(areas.length).toBeGreaterThan(0)
    expect(shadeAreas(grid, { lat: 41, lng: -86.13 }, 3000, 10)).toEqual([])
  })
})

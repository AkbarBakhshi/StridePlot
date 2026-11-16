import { describe, expect, it } from 'vitest'
import { isCoveredBy, outsideCoverageMessage, type CoverageGrid } from '@/lib/coverage'

const CELL = 0.05
const row = (lat: number) => Math.floor(lat / CELL)
const col = (lng: number) => Math.floor(lng / CELL)

/** Dense data over a 1° box around central Indiana, and a few stray nodes far to the east. */
const grid: CoverageGrid = {
  cell_lat: CELL,
  cell_lng: CELL,
  rows: Object.fromEntries([
    ...Array.from({ length: 20 }, (_, i) => [row(39.5) + i, [col(-86.6), col(-85.6), 1000]]),
    [row(39.96), [col(-83.0), col(-83.0), 12]],
  ]),
}

describe('coverage (G-03)', () => {
  it('accepts starts inside the extract, and just past its edge', () => {
    expect(isCoveredBy(grid, 39.97, -86.12)).toBe(true)
    // One cell beyond the last one with data: left for the routing engine to judge.
    expect(isCoveredBy(grid, 40.52, -86.12)).toBe(true)
  })

  it('turns away starts far outside it, including cells holding only stray boundary nodes', () => {
    expect(isCoveredBy(grid, 41.88, -87.63)).toBe(false)
    expect(isCoveredBy(grid, 39.96, -83.0)).toBe(false)
  })

  it('names the region in the message', () => {
    expect(outsideCoverageMessage('"Columbus, Ohio"')).toMatch(/^"Columbus, Ohio" is outside the area I have maps for\. Routes only work in \w+/)
  })
})

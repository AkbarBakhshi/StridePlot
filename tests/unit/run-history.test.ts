// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { addLinesToCells, cellsNear, familiarShare, parseGpx, type CellKey } from '@/lib/run-history'
import { CARMEL, walk } from './helpers'

describe('run history', () => {
  const run = walk(CARMEL, 0, 1)
  const cells = new Set<CellKey>()
  addLinesToCells([run], cells)

  it('counts a route over the same path as familiar', () => {
    expect(familiarShare(run, cells)).toBe(1)
  })

  it('tolerates GPS drift and the other side of the road', () => {
    const otherSide = walk([CARMEL[0], CARMEL[1] + 0.0002], 0, 1) // ~17 m east
    expect(familiarShare(otherSide, cells)).toBeGreaterThan(0.9)
  })

  it('treats a parallel street a few blocks away as new', () => {
    const parallel = walk([CARMEL[0], CARMEL[1] + 0.006], 0, 1) // ~500 m east
    expect(familiarShare(parallel, cells)).toBe(0)
  })

  it('only sends cells near the start', () => {
    const far = new Set(cells)
    addLinesToCells([walk([CARMEL[0] + 0.3, CARMEL[1]], 0, 1)], far)
    const near = cellsNear(far, { lat: CARMEL[0], lng: CARMEL[1] }, 3000)
    expect(near.length).toBe(cells.size)
  })

  it('parses tracks and routes from GPX and ignores anything else', () => {
    const gpx = `<?xml version="1.0"?>
      <gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
        <trk><trkseg>
          <trkpt lat="39.97" lon="-86.12"/><trkpt lat="39.971" lon="-86.12"/><trkpt lat="bad" lon="-86.12"/>
        </trkseg></trk>
        <rte><rtept lat="39.95" lon="-86.10"/><rtept lat="39.951" lon="-86.10"/></rte>
      </gpx>`
    const lines = parseGpx(gpx)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toEqual([[39.97, -86.12], [39.971, -86.12]])
    expect(parseGpx('not a gpx file')).toEqual([])
  })
})

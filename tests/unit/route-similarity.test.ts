import { describe, expect, it } from 'vitest'
import { pickDistinct, routeCells, sharedGround } from '@/lib/scoring/route-similarity'
import { CARMEL, path, walk, type LatLng } from './helpers'

const square = (from: LatLng, side: number) => path(from, [[0, side], [90, side], [180, side], [270, side]])

describe('route similarity', () => {
  it('treats the same ground as the same route whatever the vertices or direction', () => {
    const coarse = walk(CARMEL, 90, 1, 4)
    const fine = walk(CARMEL, 90, 1, 60)
    expect(sharedGround(routeCells(coarse), routeCells(fine))).toBeGreaterThan(0.9)
    expect(sharedGround(routeCells(fine), routeCells([...fine].reverse()))).toBe(1)
  })

  it('tells different loops apart', () => {
    const north = square(CARMEL, 1)
    const south = path(CARMEL, [[180, 1], [270, 1], [0, 1], [90, 1]])
    expect(sharedGround(routeCells(north), routeCells(south))).toBeLessThan(0.1)
  })

  it('keeps the best route and skips near-copies of it', () => {
    const loop = square(CARMEL, 1)
    const nearCopy = [...loop.slice(0, -3), ...walk(loop[loop.length - 4], 250, 0.15, 3).slice(1)]
    const other = path(CARMEL, [[180, 1], [270, 1], [0, 1], [90, 1]])
    const picked = pickDistinct([loop, nearCopy, other], (route) => route, 5)
    expect(picked).toEqual([loop, other])
    expect(pickDistinct([loop, other, nearCopy], (route) => route, 1)).toEqual([loop])
  })
})

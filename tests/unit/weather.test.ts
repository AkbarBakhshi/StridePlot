import { describe, expect, it } from 'vitest'
import { compassPoint, headwindBalance } from '@/lib/weather'
import { CARMEL, path } from './helpers'

describe('weather', () => {
  it('names compass points', () => {
    expect(compassPoint(0)).toBe('N')
    expect(compassPoint(350)).toBe('N')
    expect(compassPoint(225)).toBe('SW')
    expect(compassPoint(-90)).toBe('W')
  })

  describe('headwindBalance', () => {
    const northAndBack = path(CARMEL, [[0, 2], [180, 2]])

    it('is +1 when the runner heads into the wind first', () => {
      expect(headwindBalance(northAndBack, 0)).toBeCloseTo(1, 1)
    })

    it('is -1 when the wind is behind them on the way out', () => {
      expect(headwindBalance(northAndBack, 180)).toBeCloseTo(-1, 1)
    })

    it('is about 0 for a crosswind', () => {
      expect(Math.abs(headwindBalance(northAndBack, 90))).toBeLessThan(0.05)
    })
  })
})

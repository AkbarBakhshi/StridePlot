import { describe, expect, it } from 'vitest'
import { openSheetHeights, settleSheet } from '@/lib/sheet-snap'

const heights = { collapsed: 120, ...openSheetHeights(800) } // half 416, full 680

describe('settleSheet', () => {
  it('settles on the nearest height when let go slowly', () => {
    expect(settleSheet(150, 0, heights)).toBe('collapsed')
    expect(settleSheet(450, 0, heights)).toBe('half')
    expect(settleSheet(640, 0, heights)).toBe('full')
  })

  it('carries a flick on to the next height', () => {
    // A quick flick down from just below half closes it; a quick flick up from half opens it fully.
    expect(settleSheet(380, 1.2, heights)).toBe('collapsed')
    expect(settleSheet(450, -1.2, heights)).toBe('full')
  })
})

describe('openSheetHeights', () => {
  it('matches the sheet CSS: half at least 26rem up to 70%, full 85%', () => {
    expect(openSheetHeights(800)).toEqual({ half: 416, full: 680 })
    expect(openSheetHeights(1000).half).toBe(500)
    expect(openSheetHeights(500).half).toBe(350)
  })
})

import { describe, expect, it } from 'vitest'
import { validateRoute } from '@/lib/scoring/validate-route'
import type { RouteScore } from '@/lib/types'

const score = (failures: string[], overall = 80): RouteScore => ({
  overall,
  dimensions: { surface_quality: 80, safety: 80, preference_match: 80, elevation_match: 80, continuity: 80 },
  warnings: [],
  failures,
})

describe('validateRoute', () => {
  it('passes a clean route', () => {
    expect(validateRoute(score([]))).toMatchObject({ passed: true, shape_only: false })
  })

  it('marks loop-shape problems as shape-only, so stops the runner asked for can outrank them', () => {
    const result = validateRoute(score(['Route doubles back on itself for ~14% of its path mid-run']))
    expect(result).toMatchObject({ passed: false, shape_only: true, should_retry: true })
  })

  it('treats using an avoided road as a hard failure', () => {
    const result = validateRoute(
      score(['Route doubles back on itself for ~5%', 'Route runs along 116th Street for 0.4 mi, which you asked to avoid'])
    )
    expect(result).toMatchObject({ passed: false, shape_only: false, should_retry: true })
  })

  it('fails low-quality routes even without specific failures', () => {
    expect(validateRoute(score([], 20)).passed).toBe(false)
  })
})

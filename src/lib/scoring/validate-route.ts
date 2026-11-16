import type { RouteScore } from '../types'

export interface ValidationResult {
  passed: boolean
  failures: string[]
  warnings: string[]
  should_retry: boolean
  /** Every failure is about loop shape (retracing), not about where the route goes. */
  shape_only: boolean
}

/**
 * Validate a scored route. Returns pass/fail and whether a retry is worthwhile.
 *
 * Hard failures (should_retry = true) — a different waypoint arrangement may fix these:
 *   - Route uses an explicitly avoided road
 *   - More than 40% on avoided surface types
 *   - More than 0.5 miles on highway
 *
 * Soft failures (passed = false, should_retry = false):
 *   - Overall score below 30 (bad but not fixable by changing waypoints)
 */
export function validateRoute(score: RouteScore): ValidationResult {
  const failures: string[] = [...score.failures]
  const warnings: string[] = [...score.warnings]
  let shouldRetry = false

  if (failures.some((f) => f.includes('asked to avoid'))) shouldRetry = true
  if (failures.some((f) => / of highway$/.test(f))) shouldRetry = true
  if (failures.some((f) => f.includes('avoided surface types'))) shouldRetry = true
  if (failures.some(isShapeFailure)) shouldRetry = true

  if (score.overall < 30 && !shouldRetry) {
    failures.push(`Route quality score is ${score.overall}/100 — below minimum threshold`)
  }

  return {
    passed: failures.length === 0,
    failures,
    warnings,
    should_retry: shouldRetry,
    shape_only: failures.length > 0 && failures.every(isShapeFailure),
  }
}

export function isShapeFailure(failure: string): boolean {
  return failure.includes('doubles back') || failure.includes('more out-and-back than loop')
}

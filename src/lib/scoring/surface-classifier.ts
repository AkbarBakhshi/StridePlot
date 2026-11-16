import type { RouteSegment } from '../routing/route-result'
import type { SurfaceType } from '../types'

export interface ClassificationResult {
  surface_type: SurfaceType
  confidence: 'high' | 'medium' | 'low'
}

// Patterns for each surface type, ordered by specificity
const TRAIL_PATTERNS = [
  /\btrail\b/i,
  /\bpath\b/i,
  /\bgreenway\b/i,
  /\btowpath\b/i,
  /\bmonon\b/i,
  /\brail.?trail\b/i,
  /\bcreek.?(walk|path|trail)\b/i,
  /\bnature\b/i,
  /\bpark\b.*\b(path|trail|walk)\b/i,
  /\bbike.?(path|trail|route)\b/i,
  /\bcanal\b/i,
  /\blevee\b/i,
]

const HIGHWAY_PATTERNS = [
  /^i-\d/i,
  /^us.?\d/i,
  /\binterstate\b/i,
  /\bexpressway\b/i,
  /\bfreeway\b/i,
  /\bmotorway\b/i,
  /\bturnpike\b/i,
  /\bhighway\b/i,
]

const PRIMARY_ROAD_PATTERNS = [
  /^sr.?\d/i,
  /^state.?road/i,
  /^county.?road/i,
  /^cr.?\d/i,
  /\bboulevard\b/i,
  /\bblvd\b/i,
  /\bavenue\b.*\d/i,
  /\bparkway\b/i,
  /\bpike\b/i,
  /\bbypass\b/i,
]

const SIDEWALK_PATTERNS = [
  /^sidewalk/i,
  /\bwalkway\b/i,
  /\bfootbridge\b/i,
  /\bpedestrian\b/i,
  /\bcrosswalk\b/i,
]

const RESIDENTIAL_PATTERNS = [
  /\bstreet\b/i, /\bst\b$/i,
  /\bdrive\b/i,  /\bdr\b$/i,
  /\blane\b/i,   /\bln\b$/i,
  /\bcourt\b/i,  /\bct\b$/i,
  /\bcircle\b/i,
  /\bway\b/i,
  /\bplace\b/i,  /\bpl\b$/i,
  /\broad\b/i,   /\brd\b$/i,
  /\bterrace\b/i,
]

/**
 * Classify a route segment's surface type using pattern matching on name
 * and Valhalla's rough_surface flag.
 */
export function classifySegment(segment: RouteSegment): ClassificationResult {
  if (segment.surface_type) {
    return { surface_type: segment.surface_type, confidence: 'high' }
  }

  const name = segment.name || ''

  // Valhalla's rough flag is a strong signal for unpaved trails
  if (segment.rough_surface) {
    return { surface_type: 'trail', confidence: 'high' }
  }

  for (const pattern of HIGHWAY_PATTERNS) {
    if (pattern.test(name)) return { surface_type: 'highway', confidence: 'high' }
  }

  for (const pattern of TRAIL_PATTERNS) {
    if (pattern.test(name)) return { surface_type: 'trail', confidence: 'high' }
  }

  for (const pattern of PRIMARY_ROAD_PATTERNS) {
    if (pattern.test(name)) return { surface_type: 'primary_road', confidence: 'medium' }
  }

  for (const pattern of SIDEWALK_PATTERNS) {
    if (pattern.test(name)) return { surface_type: 'sidewalk', confidence: 'high' }
  }

  if (!name || name === 'Unnamed') {
    return { surface_type: 'sidewalk', confidence: 'low' }
  }

  for (const pattern of RESIDENTIAL_PATTERNS) {
    if (pattern.test(name)) return { surface_type: 'residential', confidence: 'medium' }
  }

  return { surface_type: 'residential', confidence: 'low' }
}

/**
 * Classify all segments and return a surface breakdown summary.
 */
export function classifyRoute(segments: RouteSegment[]): {
  classified: Array<{ segment: RouteSegment; classification: ClassificationResult }>
  breakdown: Record<string, { miles: number; percent: number }>
  low_confidence_miles: number
} {
  const classified = segments.map((segment) => ({
    segment,
    classification: classifySegment(segment),
  }))

  const totals: Record<string, number> = {}
  let totalDistance = 0
  let lowConfidenceMiles = 0

  for (const { segment, classification } of classified) {
    const t = classification.surface_type
    totals[t] = (totals[t] ?? 0) + segment.distance
    totalDistance += segment.distance
    if (classification.confidence === 'low') {
      lowConfidenceMiles += segment.distance
    }
  }

  const breakdown: Record<string, { miles: number; percent: number }> = {}
  for (const [type, miles] of Object.entries(totals)) {
    breakdown[type] = {
      miles: Math.round(miles * 100) / 100,
      percent: totalDistance > 0 ? Math.round((miles / totalDistance) * 100) : 0,
    }
  }

  return {
    classified,
    breakdown,
    low_confidence_miles: Math.round(lowConfidenceMiles * 100) / 100,
  }
}

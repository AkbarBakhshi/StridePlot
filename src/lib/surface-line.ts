import { SURFACE_COLORS } from './mapbox'

export interface SurfaceLine {
  coordinates: number[][]
  /** MapLibre `line-gradient` expression. Stops are strictly increasing in [0, 1]. */
  gradient: unknown[]
}

const JOIN_GAP_METERS = 3
const STOP_GAP = 1e-6

/**
 * One continuous line per connected run of segments, colored by surface.
 * A single line (instead of a layer per segment) keeps a segment's color from
 * being covered by the round cap of the segment drawn after it.
 */
export function surfaceLinesFromFeatures(
  features: GeoJSON.Feature[],
  colors: Record<string, string> = SURFACE_COLORS,
): SurfaceLine[] {
  const lines: SurfaceLine[] = []
  let coordinates: number[][] = []
  let runs: { color: string; meters: number }[] = []

  const flush = () => {
    const gradient = lineGradient(runs)
    if (coordinates.length >= 2 && gradient) lines.push({ coordinates, gradient })
    coordinates = []
    runs = []
  }

  for (const feature of features) {
    if (feature.geometry?.type !== 'LineString') continue
    const coords = feature.geometry.coordinates.filter((c) => c.length >= 2)
    if (coords.length < 2) continue
    const color = colors[String(feature.properties?.surface_type ?? '')] ?? '#78716c'

    const prev = coordinates[coordinates.length - 1]
    if (prev && gapMeters(prev, coords[0]) > JOIN_GAP_METERS) flush()

    let meters = 0
    for (const coord of coords) {
      const last = coordinates[coordinates.length - 1]
      if (last && last[0] === coord[0] && last[1] === coord[1]) continue
      if (last) meters += gapMeters(last, coord)
      coordinates.push(coord)
    }
    if (meters <= 0) continue
    const run = runs[runs.length - 1]
    if (run && run.color === color) run.meters += meters
    else runs.push({ color, meters })
  }
  flush()
  return lines
}

function lineGradient(runs: { color: string; meters: number }[]): unknown[] | null {
  const total = runs.reduce((sum, run) => sum + run.meters, 0)
  if (total <= 0) return null

  const stops: Array<[number, string]> = []
  const push = (position: number, color: string) => {
    const at = Math.min(1, Math.max(0, position))
    const prev = stops[stops.length - 1]
    if (!prev) {
      stops.push([at, color])
      return
    }
    if (at > prev[0]) {
      stops.push([at, color])
      return
    }
    // A new color starts where the previous one ended. Step past it so the
    // stop positions stay strictly increasing and the change stays sharp.
    if (prev[1] === color || prev[0] >= 1) return
    stops.push([Math.min(1, prev[0] + STOP_GAP), color])
  }

  let covered = 0
  runs.forEach((run, i) => {
    const start = covered / total
    covered += run.meters
    const end = i === runs.length - 1 ? 1 : covered / total
    push(i === 0 ? 0 : start, run.color)
    push(end, run.color)
  })

  if (stops.length === 0) return null
  if (stops[0][0] > 0) stops.unshift([0, stops[0][1]])
  if (stops[stops.length - 1][0] < 1) stops.push([1, stops[stops.length - 1][1]])

  return ['interpolate', ['linear'], ['line-progress'], ...stops.flatMap(([position, color]) => [position, color])]
}

function gapMeters(a: number[], b: number[]): number {
  const latRad = (a[1] * Math.PI) / 180
  const dLat = (b[1] - a[1]) * 111_320
  const dLng = (b[0] - a[0]) * 111_320 * Math.cos(latRad)
  return Math.hypot(dLat, dLng)
}

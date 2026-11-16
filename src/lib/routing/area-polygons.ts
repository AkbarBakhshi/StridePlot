const METERS_PER_DEG_LAT = 110540
const metersPerDegLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180)

/** Regular polygon approximating a circle, as GeoJSON ([lng, lat]). */
export function circlePolygon(
  lat: number,
  lng: number,
  radiusMeters: number,
  sides = 16
): GeoJSON.Polygon {
  const ring: [number, number][] = []
  for (let i = 0; i < sides; i++) {
    const angle = (2 * Math.PI * i) / sides
    ring.push([
      lng + (Math.sin(angle) * radiusMeters) / metersPerDegLng(lat),
      lat + (Math.cos(angle) * radiusMeters) / METERS_PER_DEG_LAT,
    ])
  }
  ring.push(ring[0])
  return { type: 'Polygon', coordinates: [ring] }
}

/**
 * Buffer polylines ([lng, lat]) into a chain of small rectangles.
 *
 * GraphHopper custom-model areas only accept simple Polygons, and buffering a whole
 * curvy road into one polygon risks self-intersections. Short rectangles (one per
 * resampled step, extended slightly at both ends so neighbours overlap) are always valid.
 */
export function corridorPolygons(
  lines: [number, number][][],
  halfWidthMeters: number,
  maxPolygons: number
): GeoJSON.Polygon[] {
  const totalMeters = lines.reduce((sum, line) => sum + lineLengthMeters(line), 0)
  if (totalMeters === 0) return []
  const stepMeters = Math.max(120, totalMeters / maxPolygons)

  const polygons: GeoJSON.Polygon[] = []
  for (const line of lines) {
    const points = resample(line, stepMeters)
    for (let i = 0; i < points.length - 1; i++) {
      const quad = rectangle(points[i], points[i + 1], halfWidthMeters)
      if (quad) polygons.push(quad)
    }
  }
  return polygons.slice(0, maxPolygons)
}

function rectangle(
  a: [number, number],
  b: [number, number],
  halfWidth: number
): GeoJSON.Polygon | null {
  const midLat = (a[1] + b[1]) / 2
  const kx = metersPerDegLng(midLat)
  const dx = (b[0] - a[0]) * kx
  const dy = (b[1] - a[1]) * METERS_PER_DEG_LAT
  const len = Math.hypot(dx, dy)
  if (len < 1) return null

  const ux = dx / len
  const uy = dy / len
  const toLngLat = (x: number, y: number, origin: [number, number]): [number, number] => [
    origin[0] + x / kx,
    origin[1] + y / METERS_PER_DEG_LAT,
  ]
  // Extend along the segment and offset perpendicular by halfWidth.
  const p1 = toLngLat(-ux * halfWidth - uy * halfWidth, -uy * halfWidth + ux * halfWidth, a)
  const p2 = toLngLat(ux * halfWidth - uy * halfWidth, uy * halfWidth + ux * halfWidth, b)
  const p3 = toLngLat(ux * halfWidth + uy * halfWidth, uy * halfWidth - ux * halfWidth, b)
  const p4 = toLngLat(-ux * halfWidth + uy * halfWidth, -uy * halfWidth - ux * halfWidth, a)
  return { type: 'Polygon', coordinates: [[p1, p2, p3, p4, p1]] }
}

function resample(line: [number, number][], stepMeters: number): [number, number][] {
  if (line.length < 2) return line
  const out: [number, number][] = [line[0]]
  let since = 0
  for (let i = 1; i < line.length; i++) {
    since += segmentMeters(line[i - 1], line[i])
    if (since >= stepMeters || i === line.length - 1) {
      out.push(line[i])
      since = 0
    }
  }
  return out
}

function lineLengthMeters(line: [number, number][]): number {
  let total = 0
  for (let i = 1; i < line.length; i++) total += segmentMeters(line[i - 1], line[i])
  return total
}

function segmentMeters(a: [number, number], b: [number, number]): number {
  const kx = metersPerDegLng((a[1] + b[1]) / 2)
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * METERS_PER_DEG_LAT)
}

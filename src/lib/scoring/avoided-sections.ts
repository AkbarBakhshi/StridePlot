import type { AvoidedSection } from '../types'

const METERS_PER_DEGREE = 111_320
const METERS_PER_MILE = 1609.344
/** Within this of the marked line counts as on it (covers the road's own sidewalk). */
const ON_SECTION_METERS = 20

/**
 * How far a route of [lat, lng] points runs along each marked section ([lng, lat] lines).
 * Only sections the route actually uses are returned.
 */
export function milesOnSections(
  coordinates: [number, number][],
  sections: AvoidedSection[]
): Array<{ name: string; miles: number }> {
  const used: Array<{ name: string; miles: number }> = []
  for (const section of sections) {
    const miles = milesAlongLines(coordinates, [section.line], ON_SECTION_METERS)
    if (miles > 0) used.push({ name: section.name, miles })
  }
  return used
}

/**
 * How far a route of [lat, lng] points runs within `withinMeters` of any of the [lng, lat]
 * lines — e.g. all the OSM ways of one named road, including its unnamed sidepaths.
 */
export function milesAlongLines(
  coordinates: [number, number][],
  lines: [number, number][][],
  withinMeters: number
): number {
  const usable = lines.filter((line) => line.length >= 2)
  if (usable.length === 0) return 0
  const padLat = withinMeters / METERS_PER_DEGREE
  const boxes = usable.map((line) => {
    const padLng = padLat / Math.cos((line[0][1] * Math.PI) / 180)
    const lngs = line.map((p) => p[0])
    const lats = line.map((p) => p[1])
    return [Math.min(...lngs) - padLng, Math.min(...lats) - padLat, Math.max(...lngs) + padLng, Math.max(...lats) + padLat]
  })
  let meters = 0
  for (let i = 1; i < coordinates.length; i++) {
    const midLat = (coordinates[i - 1][0] + coordinates[i][0]) / 2
    const midLng = (coordinates[i - 1][1] + coordinates[i][1]) / 2
    const near = usable.some((line, j) => {
      const [west, south, east, north] = boxes[j]
      return midLng >= west && midLng <= east && midLat >= south && midLat <= north &&
        distanceToLineMeters(midLat, midLng, line) <= withinMeters
    })
    if (near) meters += segmentMeters(coordinates[i - 1], coordinates[i])
  }
  return meters / METERS_PER_MILE
}

function distanceToLineMeters(lat: number, lng: number, line: [number, number][]): number {
  const kx = METERS_PER_DEGREE * Math.cos((lat * Math.PI) / 180)
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - lng) * kx
    const ay = (line[i - 1][1] - lat) * METERS_PER_DEGREE
    const bx = (line[i][0] - lng) * kx
    const by = (line[i][1] - lat) * METERS_PER_DEGREE
    const dx = bx - ax
    const dy = by - ay
    const lengthSq = dx * dx + dy * dy
    const t = lengthSq > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

function segmentMeters([lat1, lng1]: [number, number], [lat2, lng2]: [number, number]): number {
  const kx = METERS_PER_DEGREE * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180)
  return Math.hypot((lng2 - lng1) * kx, (lat2 - lat1) * METERS_PER_DEGREE)
}

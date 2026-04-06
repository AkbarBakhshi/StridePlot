const EARTH_RADIUS_MILES = 3958.8

/**
 * Calculate the distance between two points using the Haversine formula.
 * Returns distance in miles.
 */
export function haversineDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return EARTH_RADIUS_MILES * c
}

/**
 * Given a start point, bearing (degrees), and distance (miles),
 * calculate the destination point.
 * Bearing: 0 = north, 90 = east, 180 = south, 270 = west.
 */
export function pointAtDistance(
  lat: number,
  lng: number,
  bearingDeg: number,
  distanceMiles: number
): [number, number] {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI

  const angularDist = distanceMiles / EARTH_RADIUS_MILES
  const bearing = toRad(bearingDeg)
  const lat1 = toRad(lat)
  const lng1 = toRad(lng)

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angularDist) +
      Math.cos(lat1) * Math.sin(angularDist) * Math.cos(bearing)
  )
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angularDist) * Math.cos(lat1),
      Math.cos(angularDist) - Math.sin(lat1) * Math.sin(lat2)
    )

  return [toDeg(lat2), toDeg(lng2)]
}

/**
 * Calculate the bearing from point 1 to point 2 in degrees.
 */
export function bearing(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI

  const dLng = toRad(lng2 - lng1)
  const y = Math.sin(dLng) * Math.cos(toRad(lat2))
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLng)

  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

/**
 * Offset a waypoint toward an attraction point.
 * pull_strength: 0 = no pull, 1 = fully move to attract point.
 * Typical values: 0.2-0.4 for gentle bias.
 */
export function biasTowardPoint(
  waypointLat: number,
  waypointLng: number,
  attractLat: number,
  attractLng: number,
  pullStrength: number
): [number, number] {
  return [
    waypointLat + (attractLat - waypointLat) * pullStrength,
    waypointLng + (attractLng - waypointLng) * pullStrength,
  ]
}

/**
 * Offset a waypoint away from a repel point.
 * push_strength: 0 = no push, 1 = double the distance away.
 */
export function biasAwayFromPoint(
  waypointLat: number,
  waypointLng: number,
  repelLat: number,
  repelLng: number,
  pushStrength: number
): [number, number] {
  return [
    waypointLat + (waypointLat - repelLat) * pushStrength,
    waypointLng + (waypointLng - repelLng) * pushStrength,
  ]
}

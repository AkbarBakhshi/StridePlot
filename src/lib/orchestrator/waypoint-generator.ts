import { pointAtDistance, biasTowardPoint, biasAwayFromPoint, bearing } from './geo-utils'
import type { LoopConfig } from '../types'

/**
 * Generate waypoints for a loop where the runner's start lies on the perimeter,
 * not at the center. A true loop should wrap around the start and return to it;
 * placing the start at the geometric center inherently creates spoke-like
 * outbound and inbound segments.
 */
export function generateLoopWaypoints(config: LoopConfig): [number, number][] {
  const {
    start_lat,
    start_lng,
    target_distance_miles,
    num_waypoints,
    heading_bias,
    attract_points,
    repel_points,
    spread_multiplier = 1.0,
    random: randomFn,
  } = config
  const random = randomFn ?? Math.random

  // Start with a conservative circuity estimate (1.25) so the initial loop is
  // slightly oversized. The distance adjuster scales down quickly, whereas
  // scaling UP from a too-small loop risks waypoints in sparse-road areas.
  const circuity_factor = 1.25
  const effective_circumference = target_distance_miles / circuity_factor
  const base_radius = (effective_circumference / (2 * Math.PI)) * spread_multiplier

  const centerBearing = heading_bias ?? random() * 360

  // Nearly circular — high eccentricity keeps waypoints at uniform distance
  // from the center, which is critical for preventing out-and-back legs.
  const eccentricity = 0.92 + random() * 0.08
  const angleStep = 360 / (num_waypoints + 1)

  // Move the loop center away from the runner so the start sits on the loop
  // perimeter rather than in the middle of it.
  const [centerLat, centerLng] = pointAtDistance(
    start_lat,
    start_lng,
    (centerBearing + 180) % 360,
    base_radius
  )

  const waypoints: [number, number][] = []

  for (let i = 1; i <= num_waypoints; i++) {
    const angleDeg = centerBearing + i * angleStep
    const angleRad = (angleDeg * Math.PI) / 180

    const radiusAtAngle =
      base_radius *
      (1 /
        Math.sqrt(
          Math.cos(angleRad) ** 2 + Math.sin(angleRad) ** 2 / eccentricity ** 2
        ))

    // Small seeded jitter (±10%) for a natural shape without distorting the loop
    const perturbation = 1 + (random() - 0.5) * 0.2
    const finalRadius = radiusAtAngle * perturbation

    let [lat, lng] = pointAtDistance(centerLat, centerLng, angleDeg, finalRadius)

    if (attract_points && attract_points.length > 0) {
      for (const [aLat, aLng] of attract_points) {
        ;[lat, lng] = biasTowardPoint(lat, lng, aLat, aLng, 0.25)
      }
    }

    if (repel_points && repel_points.length > 0) {
      for (const [rLat, rLng] of repel_points) {
        ;[lat, lng] = biasAwayFromPoint(lat, lng, rLat, rLng, 0.3)
      }
    }

    waypoints.push([lat, lng])
  }

  return [[start_lat, start_lng], ...waypoints, [start_lat, start_lng]]
}

/**
 * Compute per-waypoint headings for a loop: each waypoint gets the bearing
 * toward the next waypoint, forcing Valhalla to depart in the correct
 * direction around the perimeter. The last waypoint (destination) gets
 * undefined since we only care about arriving there.
 */
export function computeLoopHeadings(
  waypoints: [number, number][]
): (number | undefined)[] {
  return waypoints.map((wp, i) => {
    if (i === waypoints.length - 1) return undefined
    const next = waypoints[i + 1]
    return bearing(wp[0], wp[1], next[0], next[1])
  })
}

/**
 * Scale all intermediate waypoints in or out from the center.
 * scale_factor > 1 makes the loop bigger, < 1 makes it smaller.
 * Start and end points are not moved.
 */
export function scaleWaypoints(
  waypoints: [number, number][],
  center_lat: number,
  center_lng: number,
  scale_factor: number
): [number, number][] {
  return waypoints.map(([lat, lng], i) => {
    if (i === 0 || i === waypoints.length - 1) return [lat, lng] as [number, number]
    const newLat = center_lat + (lat - center_lat) * scale_factor
    const newLng = center_lng + (lng - center_lng) * scale_factor
    return [newLat, newLng] as [number, number]
  })
}

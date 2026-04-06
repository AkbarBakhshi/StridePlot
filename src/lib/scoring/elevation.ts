import type { ElevationProfile, ElevationPoint } from '../types'

const VALHALLA_URL = process.env.VALHALLA_URL || 'http://localhost:8002'
const METERS_TO_FEET = 3.28084

/**
 * Fetch elevation data for a route from Valhalla's /height endpoint.
 *
 * We sample coordinates to keep the request reasonable — a 7-mile route
 * may have 2000+ points, but ~100-200 samples make a smooth profile.
 * Falls back to a flat profile rather than failing the whole route.
 */
export async function getElevationProfile(
  coordinates: [number, number][], // [lat, lng] pairs
  totalDistanceMiles: number
): Promise<ElevationProfile> {
  // Aim for one sample per 0.05 miles, clamped between 20 and 300 points
  const targetPoints = Math.min(Math.max(Math.ceil(totalDistanceMiles / 0.05), 20), 300)
  const sampleInterval = Math.max(1, Math.floor(coordinates.length / targetPoints))

  const sampledCoords: [number, number][] = []
  for (let i = 0; i < coordinates.length; i += sampleInterval) {
    sampledCoords.push(coordinates[i])
  }
  if (sampledCoords[sampledCoords.length - 1] !== coordinates[coordinates.length - 1]) {
    sampledCoords.push(coordinates[coordinates.length - 1])
  }

  const shape = sampledCoords.map(([lat, lng]) => ({ lat, lon: lng }))

  try {
    const response = await fetch(`${VALHALLA_URL}/height`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shape, range: true }),
    })

    if (!response.ok) {
      console.error(`Elevation request failed: ${response.status}`)
      return buildFlatProfile(sampledCoords, totalDistanceMiles)
    }

    const data = await response.json()

    const rangeHeights: [number, number][] = data.range_height || []
    const heights: number[] = data.height || []

    if (rangeHeights.length > 0) {
      return buildProfileFromRange(rangeHeights, sampledCoords)
    }
    if (heights.length > 0) {
      return buildProfileFromHeights(heights, sampledCoords, totalDistanceMiles)
    }
  } catch (err) {
    console.error('Elevation fetch error:', err)
  }

  return buildFlatProfile(sampledCoords, totalDistanceMiles)
}

function buildProfileFromRange(
  rangeHeights: [number, number][],
  coords: [number, number][]
): ElevationProfile {
  const points: ElevationPoint[] = []
  let totalGain = 0
  let totalLoss = 0
  let maxElev = -Infinity
  let minElev = Infinity

  for (let i = 0; i < rangeHeights.length; i++) {
    const [distMeters, heightMeters] = rangeHeights[i]
    const elevFt = heightMeters * METERS_TO_FEET
    const distMiles = distMeters * 0.000621371

    points.push({
      distance_miles: Math.round(distMiles * 1000) / 1000,
      elevation_ft: Math.round(elevFt),
      lat: coords[i]?.[0] ?? 0,
      lng: coords[i]?.[1] ?? 0,
    })

    maxElev = Math.max(maxElev, elevFt)
    minElev = Math.min(minElev, elevFt)

    if (i > 0) {
      const prevElev = rangeHeights[i - 1][1] * METERS_TO_FEET
      const diff = elevFt - prevElev
      if (diff > 0) totalGain += diff
      else totalLoss += Math.abs(diff)
    }
  }

  return {
    points,
    total_gain_ft: Math.round(totalGain),
    total_loss_ft: Math.round(totalLoss),
    max_elevation_ft: Math.round(maxElev === -Infinity ? 0 : maxElev),
    min_elevation_ft: Math.round(minElev === Infinity ? 0 : minElev),
  }
}

function buildProfileFromHeights(
  heights: number[],
  coords: [number, number][],
  totalDistanceMiles: number
): ElevationProfile {
  const points: ElevationPoint[] = []
  let totalGain = 0
  let totalLoss = 0
  let maxElev = -Infinity
  let minElev = Infinity

  for (let i = 0; i < heights.length; i++) {
    const elevFt = heights[i] * METERS_TO_FEET
    const distMiles = (i / Math.max(heights.length - 1, 1)) * totalDistanceMiles

    points.push({
      distance_miles: Math.round(distMiles * 1000) / 1000,
      elevation_ft: Math.round(elevFt),
      lat: coords[i]?.[0] ?? 0,
      lng: coords[i]?.[1] ?? 0,
    })

    maxElev = Math.max(maxElev, elevFt)
    minElev = Math.min(minElev, elevFt)

    if (i > 0) {
      const prevElev = heights[i - 1] * METERS_TO_FEET
      const diff = elevFt - prevElev
      if (diff > 0) totalGain += diff
      else totalLoss += Math.abs(diff)
    }
  }

  return {
    points,
    total_gain_ft: Math.round(totalGain),
    total_loss_ft: Math.round(totalLoss),
    max_elevation_ft: Math.round(maxElev === -Infinity ? 0 : maxElev),
    min_elevation_ft: Math.round(minElev === Infinity ? 0 : minElev),
  }
}

function buildFlatProfile(
  coords: [number, number][],
  totalDistanceMiles: number
): ElevationProfile {
  const points: ElevationPoint[] = coords.map((c, i) => ({
    distance_miles: (i / Math.max(coords.length - 1, 1)) * totalDistanceMiles,
    elevation_ft: 800, // Approximate Zionsville elevation
    lat: c[0],
    lng: c[1],
  }))
  return {
    points,
    total_gain_ft: 0,
    total_loss_ft: 0,
    max_elevation_ft: 800,
    min_elevation_ft: 800,
  }
}

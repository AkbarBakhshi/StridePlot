import type { GeocodedLocation } from '../types'

const MAPBOX_TOKEN =
  process.env.MAPBOX_ACCESS_TOKEN || process.env.NEXT_PUBLIC_MAPBOX_TOKEN

interface MapboxFeature {
  center: [number, number]
  place_name: string
  relevance: number
  bbox?: [number, number, number, number]
}

interface MapboxGeocodingResponse {
  features: MapboxFeature[]
}

/**
 * Geocode a text query to lat/lng using the Mapbox Geocoding API v5.
 *
 * @param query - Text to geocode ("Monon Trail", "234 Oak St, Zionsville IN")
 * @param proximity - Optional [lng, lat] to bias results toward
 * @param types - Optional Mapbox place types to filter by
 */
export async function geocodeText(
  query: string,
  proximity?: [number, number],
  types?: string[]
): Promise<GeocodedLocation | null> {
  if (!MAPBOX_TOKEN) {
    throw new Error('MAPBOX_ACCESS_TOKEN is not configured')
  }

  const params = new URLSearchParams({
    access_token: MAPBOX_TOKEN,
    limit: '1',
    language: 'en',
  })

  if (proximity) {
    params.set('proximity', `${proximity[0]},${proximity[1]}`)
  }

  if (types && types.length > 0) {
    params.set('types', types.join(','))
  }

  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?${params.toString()}`

  const response = await fetch(url)

  if (!response.ok) {
    console.error(`[geocoder] Failed for "${query}": ${response.status}`)
    return null
  }

  const data: MapboxGeocodingResponse = await response.json()

  if (!data.features || data.features.length === 0) {
    return null
  }

  const feature = data.features[0]

  let confidence: 'high' | 'medium' | 'low' = 'low'
  if (feature.relevance >= 0.9) confidence = 'high'
  else if (feature.relevance >= 0.7) confidence = 'medium'

  return {
    lat: feature.center[1],
    lng: feature.center[0],
    display_name: feature.place_name,
    confidence,
    raw_query: query,
    bbox: feature.bbox,
  }
}

/**
 * Geocode a road name. Returns a sample point on the road plus a bbox
 * suitable for use as an avoidance zone.
 */
export async function geocodeRoad(
  roadName: string,
  nearLat: number,
  nearLng: number
): Promise<{ sample_point: GeocodedLocation; bbox: [number, number, number, number] } | null> {
  const result = await geocodeText(roadName, [nearLng, nearLat], [
    'address',
    'poi',
    'locality',
    'place',
  ])

  if (!result) return null

  // Use returned bbox if available, otherwise build a ~0.5 mile buffer
  const bbox: [number, number, number, number] = result.bbox ?? [
    result.lng - 0.008,
    result.lat - 0.007,
    result.lng + 0.008,
    result.lat + 0.007,
  ]

  return { sample_point: result, bbox }
}

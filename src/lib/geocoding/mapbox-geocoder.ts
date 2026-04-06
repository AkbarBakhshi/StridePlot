import type { GeocodedLocation } from '../types'

const MAPBOX_TOKEN =
  process.env.MAPBOX_ACCESS_TOKEN || process.env.NEXT_PUBLIC_MAPBOX_TOKEN

const STOPWORD_TOKENS = new Set([
  'the',
  'a',
  'an',
  'near',
  'around',
  'in',
  'at',
  'from',
  'starting',
  'start',
])

interface MapboxFeature {
  center: [number, number]
  place_name: string
  relevance: number
  bbox?: [number, number, number, number]
  text?: string
  place_type?: string[]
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

  const data = await fetchGeocodingResponse(MAPBOX_TOKEN, query, proximity, types)
  if (!data?.features || data.features.length === 0) {
    return null
  }

  const feature = selectBestFeature(query, data.features, proximity)
  const localityHint = extractDowntownLocality(query)

  // Mapbox often maps "downtown <small town>" to the nearest major city's
  // downtown. If that happens, fall back to geocoding the town itself.
  if (localityHint && !normalizeText(feature.place_name).includes(normalizeText(localityHint))) {
    const fallback = await geocodeText(localityHint, proximity, ['place', 'locality', 'neighborhood'])
    if (fallback) {
      return {
        ...fallback,
        raw_query: query,
      }
    }
  }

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

async function fetchGeocodingResponse(
  accessToken: string,
  query: string,
  proximity?: [number, number],
  types?: string[]
): Promise<MapboxGeocodingResponse | null> {
  const params = new URLSearchParams({
    access_token: accessToken,
    limit: '5',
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

  return response.json()
}

function selectBestFeature(
  query: string,
  features: MapboxFeature[],
  proximity?: [number, number]
): MapboxFeature {
  const normalizedQuery = normalizeText(query)
  const queryTokens = tokenize(query).filter((token) => !STOPWORD_TOKENS.has(token))
  const downtownMatch = normalizedQuery.match(/^downtown\s+(.+)$/)
  const localityHint = downtownMatch?.[1]?.trim()

  let bestFeature = features[0]
  let bestScore = -Infinity

  for (const feature of features) {
    const placeName = normalizeText(feature.place_name)
    let score = feature.relevance * 100

    if (placeName.includes(normalizedQuery)) {
      score += 50
    }

    for (const token of queryTokens) {
      score += placeName.includes(token) ? 12 : -8
    }

    if (localityHint) {
      score += placeName.includes(localityHint) ? 80 : -80
    }

    if (proximity) {
      const distanceMiles = haversineMiles(
        proximity[1],
        proximity[0],
        feature.center[1],
        feature.center[0]
      )
      if (distanceMiles <= 5) score += 20
      else if (distanceMiles <= 15) score += 10
      else if (distanceMiles >= 35) score -= 20
    }

    if (score > bestScore) {
      bestScore = score
      bestFeature = feature
    }
  }

  return bestFeature
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^\w\s,]/g, ' ').replace(/\s+/g, ' ').trim()
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(/[\s,]+/)
    .filter((token) => token.length >= 3)
}

function extractDowntownLocality(query: string): string | null {
  const normalized = normalizeText(query)
  const leadingMatch = normalized.match(/^downtown\s+(.+)$/)
  if (leadingMatch?.[1]) return leadingMatch[1].trim()

  const trailingMatch = normalized.match(/^(.+?)\s+downtown$/)
  if (trailingMatch?.[1]) return trailingMatch[1].trim()

  return null
}

function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return 3958.8 * c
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

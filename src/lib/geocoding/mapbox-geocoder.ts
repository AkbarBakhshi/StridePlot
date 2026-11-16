import type { GeocodedLocation } from '../types'

const MAPBOX_TOKEN =
  process.env.MAPBOX_ACCESS_TOKEN || process.env.NEXT_PUBLIC_MAPBOX_TOKEN

const SEARCH_BOX_URL = 'https://api.mapbox.com/search/searchbox/v1/forward'

const MAX_RESULT_DISTANCE_MILES = 60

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
  'and',
])

interface SearchBoxFeature {
  geometry: { coordinates: [number, number] }
  properties: {
    name: string
    full_address?: string
    place_formatted?: string
    feature_type: string
    bbox?: [number, number, number, number]
  }
}

interface SearchBoxResponse {
  features?: SearchBoxFeature[]
}

/**
 * Geocode a text query to lat/lng using the Mapbox Search Box API (forward search),
 * which covers POIs such as parks, community centers and trailheads.
 *
 * @param query - Text to geocode ("Monon Center", "234 Oak St, Zionsville IN")
 * @param proximity - Optional [lng, lat] to bias results toward; results farther than
 *   maxDistanceMiles from it are discarded
 * @param types - Optional Search Box feature types to filter by
 */
export async function geocodeText(
  query: string,
  proximity?: [number, number],
  types?: string[],
  maxDistanceMiles = MAX_RESULT_DISTANCE_MILES
): Promise<GeocodedLocation | null> {
  if (!MAPBOX_TOKEN) {
    throw new Error('MAPBOX_ACCESS_TOKEN is not configured')
  }

  const features = await fetchSearchBox(MAPBOX_TOKEN, query, proximity, types)
  const selected = selectBestFeature(query, features, proximity, maxDistanceMiles)
  if (!selected) {
    return findTownNamedInQuery(MAPBOX_TOKEN, query, proximity, maxDistanceMiles)
  }
  const { feature, tokenMatchRatio } = selected
  const localityHint = extractDowntownLocality(query)

  // "downtown <small town>" can resolve to a bigger city's downtown; fall back to the town itself.
  if (localityHint && !normalizeText(describe(feature)).includes(normalizeText(localityHint))) {
    const fallback = await geocodeText(localityHint, proximity, ['place', 'locality', 'neighborhood'], maxDistanceMiles)
    if (fallback) {
      return { ...fallback, raw_query: query }
    }
  }

  const confidence: GeocodedLocation['confidence'] =
    tokenMatchRatio >= 0.8 ? 'high' : tokenMatchRatio >= 0.5 ? 'medium' : 'low'

  return {
    lat: feature.geometry.coordinates[1],
    lng: feature.geometry.coordinates[0],
    display_name: describe(feature),
    confidence,
    raw_query: query,
    bbox: feature.properties.bbox,
  }
}

async function fetchSearchBox(
  accessToken: string,
  query: string,
  proximity?: [number, number],
  types?: string[]
): Promise<SearchBoxFeature[]> {
  const params = new URLSearchParams({
    q: query,
    access_token: accessToken,
    limit: '8',
    language: 'en',
  })

  if (proximity) {
    params.set('proximity', `${proximity[0]},${proximity[1]}`)
  }

  if (types && types.length > 0) {
    params.set('types', types.join(','))
  }

  const response = await fetch(`${SEARCH_BOX_URL}?${params.toString()}`)

  if (!response.ok) {
    console.error(`[geocoder] Search Box failed for "${query}": ${response.status}`)
    return []
  }

  const data = (await response.json()) as SearchBoxResponse
  return data.features ?? []
}

function describe(feature: SearchBoxFeature): string {
  const { name, full_address, place_formatted } = feature.properties
  if (full_address) return full_address.startsWith(name) ? full_address : `${name}, ${full_address}`
  return place_formatted ? `${name}, ${place_formatted}` : name
}

function selectBestFeature(
  query: string,
  features: SearchBoxFeature[],
  proximity: [number, number] | undefined,
  maxDistanceMiles: number
): { feature: SearchBoxFeature; tokenMatchRatio: number } | null {
  const normalizedQuery = normalizeText(query)
  const queryTokens = tokenize(query).filter((token) => !STOPWORD_TOKENS.has(token))
  const localityHint = extractDowntownLocality(query)

  let best: { feature: SearchBoxFeature; tokenMatchRatio: number } | null = null
  let bestScore = -Infinity

  for (const [rank, feature] of features.entries()) {
    const [lng, lat] = feature.geometry.coordinates
    const distanceMiles = proximity ? haversineMiles(proximity[1], proximity[0], lat, lng) : 0
    // A runner's start or landmark is never hundreds of miles away; a distant match
    // (e.g. "Carmel Arts District" → Carmiel, Israel) is a geocoder miss, not an answer.
    if (distanceMiles > maxDistanceMiles) continue

    const placeName = normalizeText(describe(feature))
    const matchedTokens = queryTokens.filter((token) => placeName.includes(token)).length
    const tokenMatchRatio = queryTokens.length > 0 ? matchedTokens / queryTokens.length : 1
    // "Fishers Municipal Center" → "Center, Kokomo" shares one generic word; that's a miss.
    if (queryTokens.length >= 2 && tokenMatchRatio < 0.5) continue

    // Search Box returns results best-first; keep that as the base signal.
    let score = 100 - rank * 10
    if (placeName.includes(normalizedQuery)) score += 50
    score += matchedTokens * 12 - (queryTokens.length - matchedTokens) * 8
    if (localityHint) score += placeName.includes(localityHint) ? 80 : -80
    if (distanceMiles <= 5) score += 20
    else if (distanceMiles <= 15) score += 10

    if (score > bestScore) {
      bestScore = score
      best = { feature, tokenMatchRatio }
    }
  }

  return best
}

/**
 * When the exact POI isn't in Search Box, fall back to a town named in the query
 * ("Fishers Municipal Center" → Fishers, IN) with low confidence so the UI can say so.
 */
async function findTownNamedInQuery(
  accessToken: string,
  query: string,
  proximity: [number, number] | undefined,
  maxDistanceMiles: number
): Promise<GeocodedLocation | null> {
  const candidates = tokenize(query).filter(
    (token) => !STOPWORD_TOKENS.has(token) && !GENERIC_PLACE_TOKENS.has(token)
  )

  for (const token of candidates.slice(0, 2)) {
    const features = await fetchSearchBox(accessToken, token, proximity, ['place', 'locality'])
    const town = features.find((feature) => {
      const [lng, lat] = feature.geometry.coordinates
      const distanceMiles = proximity ? haversineMiles(proximity[1], proximity[0], lat, lng) : 0
      return normalizeText(feature.properties.name) === token && distanceMiles <= maxDistanceMiles
    })
    if (town) {
      return {
        lat: town.geometry.coordinates[1],
        lng: town.geometry.coordinates[0],
        display_name: describe(town),
        confidence: 'low',
        raw_query: query,
        bbox: town.properties.bbox,
      }
    }
  }

  return null
}

const GENERIC_PLACE_TOKENS = new Set([
  'center', 'centre', 'municipal', 'community', 'city', 'hall', 'park', 'parks', 'trail',
  'trailhead', 'path', 'greenway', 'school', 'high', 'middle', 'elementary', 'library',
  'district', 'arts', 'design', 'road', 'street', 'avenue', 'lake', 'creek', 'river',
  'station', 'parking', 'lot', 'north', 'south', 'east', 'west', 'downtown', 'main',
  'church', 'club', 'gym', 'ymca', 'store', 'shop', 'office', 'building', 'plaza', 'square',
])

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

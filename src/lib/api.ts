import type { GenerateRouteResponse, GeocodedLocation, LiveRoute } from './types'

/**
 * Reverse-geocode a lat/lng to a human-readable place name using Mapbox.
 * Returns "your location" on any failure so callers can always display something.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN
  if (!token) return 'your location'
  try {
    const res = await fetch(
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?types=neighborhood,locality,place&limit=1&access_token=${token}`
    )
    if (!res.ok) return 'your location'
    const data = await res.json() as { features?: Array<{ place_name?: string }> }
    return data.features?.[0]?.place_name ?? 'your location'
  } catch {
    return 'your location'
  }
}

export interface ParseGeocodeResult {
  parsed: Record<string, unknown>
  interpretation: string
  is_route_request: boolean
  geocoded: {
    start: GeocodedLocation | null
    geocoded_constraints: {
      include_places: Array<{ name: string; location: { lat: number; lng: number } }>
      avoid_places: Array<{ name: string; location: { lat: number; lng: number } }>
      avoid_roads: Array<{ name: string; bbox: [number, number, number, number] }>
      stay_near: Array<{ name: string; location: { lat: number; lng: number } }>
    }
    failed_geocodes: Array<{ raw_text: string; reason: string }>
  }
}

export async function parseAndGeocode(
  prompt: string,
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
  userLocation?: { lat: number; lng: number }
): Promise<ParseGeocodeResult> {
  const res = await fetch('/api/parse-prompt?geocode=true', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      conversation_history: conversationHistory,
      user_location: userLocation,
      user_home_lat: userLocation?.lat,
      user_home_lng: userLocation?.lng,
    }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error ?? `Parse failed: ${res.status}`)
  }

  return res.json()
}

export async function generateRoute(
  parsed: Record<string, unknown>,
  start: { lat: number; lng: number },
  geocodedConstraints?: ParseGeocodeResult['geocoded']['geocoded_constraints'],
  interpretation?: string
): Promise<GenerateRouteResponse> {
  const res = await fetch('/api/generate-route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      parsed,
      start,
      geocoded_constraints: geocodedConstraints,
      interpretation,
    }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error ?? `Route generation failed: ${res.status}`)
  }

  return res.json()
}

export async function createSharedRoute(
  route: LiveRoute
): Promise<{ id: string; url: string }> {
  const res = await fetch('/api/shared-route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ route }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error ?? `Share failed: ${res.status}`)
  }

  return res.json()
}

export async function fetchSharedRoute(id: string): Promise<LiveRoute> {
  const res = await fetch(`/api/shared-route?id=${encodeURIComponent(id)}`)

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error ?? `Shared route fetch failed: ${res.status}`)
  }

  const data = (await res.json()) as { route: LiveRoute }
  return data.route
}

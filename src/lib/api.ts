import type {
  AddStopRequest,
  AddStopResponse,
  ConversationTurn,
  GenerateRouteRequest,
  GenerateRouteResponse,
  GeocodedLocation,
  LiveRoute,
  ParsedRouteRequest,
  PreferenceUpdate,
  RouteFacts,
  StandingPreferences,
} from './types'
import type { SharedRoute } from './shared-route-store'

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

/**
 * The town or city around a point, as "Fishers, Indiana", for the feedback form's "where"
 * question. Null when it can't be found, so the form is left for the runner to fill in.
 */
export async function reverseGeocodeArea(lat: number, lng: number, signal?: AbortSignal): Promise<string | null> {
  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN
  if (!token) return null
  try {
    const res = await fetch(
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?types=place,locality&limit=1&access_token=${token}`,
      { signal }
    )
    if (!res.ok) return null
    const data = (await res.json()) as { features?: MapboxPlace[] }
    return areaName(data.features?.[0])
  } catch {
    return null
  }
}

export interface MapboxPlace {
  text?: string
  context?: Array<{ id?: string; text?: string }>
}

/** "Fishers" in "Indiana" → "Fishers, Indiana"; the town alone when the state is missing. */
export function areaName(place: MapboxPlace | undefined): string | null {
  const town = place?.text?.trim()
  if (!town) return null
  const region = place?.context?.find((c) => c.id?.startsWith('region.'))?.text?.trim()
  return region ? `${town}, ${region}` : town
}

export interface ParseGeocodeResult {
  parsed: ParsedRouteRequest
  interpretation: string
  is_route_request: boolean
  wants_different_route: boolean
  remember_preferences: PreferenceUpdate | null
  geocoded: {
    start: GeocodedLocation | null
    end?: GeocodedLocation | null
    geocoded_constraints: Required<NonNullable<GenerateRouteRequest['geocoded_constraints']>>
    failed_geocodes: Array<{ raw_text: string; reason: string }>
    /** The start is outside the map; nothing else was looked up. */
    coverage_error?: string
  }
}

export async function parseAndGeocode(
  prompt: string,
  conversationHistory: ConversationTurn[],
  userLocation?: { lat: number; lng: number },
  routeContext?: {
    previous_request: ParsedRouteRequest | null
    current_route: RouteFacts | null
    standing_preferences?: StandingPreferences | null
    pace_minutes_per_mile?: number | null
    units?: 'mi' | 'km'
    home_location?: { lat: number; lng: number; name?: string } | null
    proximity?: { lat: number; lng: number } | null
  },
  signal?: AbortSignal
): Promise<ParseGeocodeResult> {
  const res = await fetch('/api/parse-prompt?geocode=true', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      conversation_history: conversationHistory,
      user_location: userLocation,
      previous_request: routeContext?.previous_request ?? null,
      current_route: routeContext?.current_route ?? null,
      standing_preferences: routeContext?.standing_preferences ?? null,
      now: new Date().toString(),
      pace_minutes_per_mile: routeContext?.pace_minutes_per_mile ?? null,
      units: routeContext?.units ?? 'mi',
      home_location: routeContext?.home_location ?? null,
      proximity: routeContext?.proximity ?? null,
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
  parsed: ParsedRouteRequest,
  start: { lat: number; lng: number },
  geocodedConstraints?: ParseGeocodeResult['geocoded']['geocoded_constraints'],
  interpretation?: string,
  variation?: number,
  personal?: Pick<GenerateRouteRequest, 'avoid_lines' | 'familiar_cells' | 'end' | 'pace_minutes_per_mile' | 'units'>,
  signal?: AbortSignal
): Promise<GenerateRouteResponse> {
  const res = await fetch('/api/generate-route', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      parsed,
      start,
      geocoded_constraints: geocodedConstraints,
      interpretation,
      variation,
      ...personal,
    }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error ?? `Route generation failed: ${res.status}`)
  }

  return res.json()
}

/** The route with a side trip to a stop the runner picked on the map (priced before it's applied). */
export async function addStop(body: AddStopRequest, signal?: AbortSignal): Promise<AddStopResponse> {
  const res = await fetch('/api/add-stop', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as AddStopResponse
  if (!res.ok && !data.error) return { success: false, error: `Adding the stop failed: ${res.status}` }
  return data
}

/** A share link for the route, with the request behind it when there is one so it can be refined. */
export async function createSharedRoute(
  route: LiveRoute,
  context?: Pick<SharedRoute, 'parsed' | 'request'>
): Promise<{ id: string; url: string }> {
  const res = await fetch('/api/shared-route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ route, ...context }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error ?? `Share failed: ${res.status}`)
  }

  return res.json()
}

export async function fetchSharedRoute(id: string): Promise<SharedRoute> {
  const res = await fetch(`/api/shared-route?id=${encodeURIComponent(id)}`)

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error ?? `Shared route fetch failed: ${res.status}`)
  }

  const data = (await res.json()) as SharedRoute
  return { route: data.route, parsed: data.parsed ?? null, request: data.request ?? null }
}

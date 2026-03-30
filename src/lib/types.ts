export type SurfaceType = 'trail' | 'greenway' | 'sidewalk' | 'residential' | 'residential_quiet' | 'primary_road' | 'highway' | 'any'

export interface RouteSegment {
  geometry: GeoJSON.LineString
  surface_type: SurfaceType
  name: string
  distance_miles: number
}

export interface ElevationPoint {
  distance_miles: number
  elevation_ft: number
  surface_type: SurfaceType
}

export interface RouteResponse {
  id: string
  distance_miles: number
  estimated_minutes: number
  elevation_gain_ft: number
  elevation_loss_ft: number
  geometry: GeoJSON.LineString
  segments: RouteSegment[]
  summary: string
  waypoints: [number, number][]
  elevation_profile: ElevationPoint[]
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: Date
  routeId?: string
  isTyping?: boolean
}

// --- Intent parser types ---

export interface StartLocation {
  type: 'current' | 'address' | 'named_place'
  address?: string
  place_name?: string
}

export interface DistanceSpec {
  target_miles?: number
  min_miles?: number
  max_miles?: number
}

export interface SurfacePreferences {
  preferred: SurfaceType[]
  avoid: SurfaceType[]
}

export interface NamedConstraints {
  include_places: string[]
  avoid_places: string[]
  avoid_roads: string[]
  stay_near: string[]
  loop: boolean
  out_and_back: boolean
  point_to_point: boolean
}

export interface ParsedRouteRequest {
  start_location: StartLocation
  distance: DistanceSpec
  surface_preferences: SurfacePreferences
  constraints: NamedConstraints
  elevation_preference: 'flat' | 'hilly' | 'mixed' | null
  time_of_day: 'morning' | 'afternoon' | 'evening' | 'night' | null
  notes: string
}

export interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface ParsePromptRequest {
  prompt: string
  conversation_history?: ConversationTurn[]
  user_location?: { lat: number; lng: number }
}

export interface ParsePromptResponse {
  parsed: ParsedRouteRequest
  interpretation: string
}

// --- Geocoding types ---

export interface GeocodedLocation {
  lat: number
  lng: number
  display_name: string
  confidence: 'high' | 'medium' | 'low'
  raw_query: string
  bbox?: [number, number, number, number]
}

export interface GeocodedPlace {
  name: string
  location: GeocodedLocation
}

export interface GeocodedRoad {
  name: string
  bbox: [number, number, number, number]
  sample_point: GeocodedLocation
}

export interface FailedGeocode {
  raw_text: string
  reason: string
}

export interface GeocodedRouteParams {
  parsed: ParsedRouteRequest
  start: GeocodedLocation | null
  geocoded_constraints: {
    include_places: GeocodedPlace[]
    avoid_places: GeocodedPlace[]
    avoid_roads: GeocodedRoad[]
    stay_near: GeocodedPlace[]
  }
  failed_geocodes: FailedGeocode[]
}

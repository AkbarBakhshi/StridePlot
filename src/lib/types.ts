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
  lat: number
  lng: number
  surface_type?: SurfaceType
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
  type?: 'info' | 'warning' | 'error'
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
  is_route_request: boolean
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

// === Orchestrator Types ===

export interface GenerateRouteRequest {
  parsed: Record<string, unknown>
  start: {
    lat: number
    lng: number
  }
  geocoded_constraints?: {
    include_places?: Array<{ name: string; location: { lat: number; lng: number } }>
    avoid_places?: Array<{ name: string; location: { lat: number; lng: number } }>
    avoid_roads?: Array<{ name: string; bbox: [number, number, number, number] }>
    stay_near?: Array<{ name: string; location: { lat: number; lng: number } }>
  }
  interpretation?: string
}

export interface ElevationProfile {
  points: ElevationPoint[]
  total_gain_ft: number
  total_loss_ft: number
  max_elevation_ft: number
  min_elevation_ft: number
}

export interface RouteScore {
  overall: number
  dimensions: {
    surface_quality: number
    safety: number
    preference_match: number
    elevation_match: number
    continuity: number
  }
  warnings: string[]
  failures: string[]
}

export interface LoopAttemptDebug {
  attempt: number
  num_waypoints: number
  spread_multiplier: number
  distance_miles: number
  distance_error_miles: number
  within_tolerance: boolean
  backtrack_ratio: number
  validation_passed: boolean
  should_retry: boolean
  failures: string[]
  warnings: string[]
}

export interface RouteDebugInfo {
  selected_attempt?: number
  loop_attempts?: LoopAttemptDebug[]
}

export interface GeneratedRoute {
  id: string
  distance_miles: number
  estimated_minutes: number
  elevation_gain_ft: number
  elevation_loss_ft: number
  elevation_profile?: ElevationProfile
  score?: RouteScore
  geojson: GeoJSON.FeatureCollection
  surface_breakdown: Record<string, { miles: number; percent: number }>
  summary: string
  waypoints_used: [number, number][]
  bbox: [number, number, number, number]
}

export interface GenerateRouteResponse {
  success: boolean
  route: GeneratedRoute | null
  alternatives?: GeneratedRoute[]
  iterations: number
  error?: string
  debug?: RouteDebugInfo
}

export type LiveRoute = GeneratedRoute

export interface LoopConfig {
  start_lat: number
  start_lng: number
  target_distance_miles: number
  tolerance_pct: number
  num_waypoints: number
  heading_bias?: number
  /** Multiplier on the initial radius estimate. Values >1 spread waypoints farther
   *  from the start, forcing Valhalla to find distinct outbound/return paths. */
  spread_multiplier?: number
  attract_points?: [number, number][]
  repel_points?: [number, number][]
  exclude_locations?: [number, number][]
  surface_preferences?: Record<string, unknown>
  elevation_preference?: string
  lighting_required?: boolean
  time_of_day?: string | null
  random?: () => number
}

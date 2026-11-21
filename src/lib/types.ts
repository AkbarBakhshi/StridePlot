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
  /** Epoch milliseconds (kept as a number so it survives JSON persistence). */
  timestamp: number
  routeId?: string
  /** Facts about the route this assistant message presented, replayed to the parser as context. */
  routeFacts?: RouteFacts
  isTyping?: boolean
  type?: 'info' | 'warning' | 'error'
  /** What the app understood from the request this message answers, as short labels. */
  understood?: string[]
  /** The prompt that failed, so the runner can try it again from the error. */
  retryPrompt?: string
}

/** Compact, model-readable facts about a generated route. */
export interface RouteFacts {
  start_name: string | null
  distance_miles: number
  estimated_minutes: number
  elevation_gain_ft: number
  /** Surface type → percent of route distance. */
  surface_percent: Record<string, number>
  /** Most-used named roads/trails, longest first. */
  road_names: string[]
  warnings: string[]
  /** Stops, water, wind, shade, novelty — see GeneratedRoute.highlights. */
  highlights?: string[]
}

// --- Intent parser types ---

export interface StartLocation {
  /** 'home' is the runner's saved home; without one it falls back to where they are. */
  type: 'current' | 'home' | 'address' | 'named_place'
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

/** Runner-specific asks beyond shape and surface. */
export interface RunnerNeeds {
  /** Fewer traffic lights and road crossings (tempo runs, intervals, "no stopping"). */
  minimize_stops: boolean
  /** Required longest stretch without a crossing, e.g. for intervals. */
  uninterrupted_miles: number | null
  water: boolean
  restroom: boolean
  /** "Two bathroom stops" → 2; null for one. Absent on requests parsed before it existed. */
  restroom_stops?: number | null
  /** "Water twice" → 2; null for one. Absent on requests parsed before it existed. */
  water_stops?: number | null
  /** "A bathroom in the first 3 miles" → 3 */
  restroom_within_miles: number | null
  /** "Water every 3 miles" → 3 */
  max_miles_between_water: number | null
  prefer_shade: boolean
  /** "Somewhere I haven't run" — avoid streets from the runner's imported history. */
  prefer_new: boolean
  /** "Well-lit streets" — favour streets mapped as lit. Absent on requests parsed before it existed. */
  prefer_lit?: boolean
}

export interface ParsedRouteRequest {
  start_location: StartLocation
  distance: DistanceSpec
  surface_preferences: SurfacePreferences
  constraints: NamedConstraints
  elevation_preference: 'flat' | 'hilly' | 'mixed' | null
  time_of_day: 'morning' | 'afternoon' | 'evening' | 'night' | null
  /** Absent on requests parsed before these fields existed. */
  runner_needs?: RunnerNeeds
  /** "Run for 45 minutes"; turned into a distance at the runner's pace when no distance was given. */
  duration_minutes?: number | null
  /** A pace the runner stated in this message, converted to minutes per mile. */
  pace_minutes_per_mile?: number | null
  /** Days from today the run is planned for (0 = today), when the runner said. */
  run_day_offset?: number | null
  /** Hour of day (0–23, local) the run starts, when the runner gave a clock time. */
  run_hour?: number | null
  /** Where a point-to-point run ends: an address or place name. */
  end_location?: string | null
}

/** Standing preferences the runner asked to remember ("never route me on 116th Street"). */
export interface StandingPreferences {
  avoid_roads: string[]
  avoid_surfaces: SurfaceType[]
  preferred_surfaces: SurfaceType[]
}

export interface PreferenceUpdate extends StandingPreferences {
  /** Previously remembered items the runner no longer wants applied. */
  forget: string[]
}

export interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
  /** Present on assistant turns that showed a route. */
  route?: RouteFacts
}

export interface ParsePromptRequest {
  prompt: string
  conversation_history?: ConversationTurn[]
  user_location?: { lat: number; lng: number }
  /** Parameters behind the route currently on the map, so follow-ups can modify them. */
  previous_request?: ParsedRouteRequest | null
  /** Facts about the route currently on the map (the selected option). */
  current_route?: RouteFacts | null
  /** Remembered preferences, applied to every request unless the runner overrides them. */
  standing_preferences?: StandingPreferences | null
  /** The runner's clock, e.g. "Sat Nov 14 2026 12:30:00 GMT-0500", so "tomorrow at 6" can be resolved. */
  now?: string
  /** The runner's usual pace in minutes per mile, when known. */
  pace_minutes_per_mile?: number | null
  /** The unit the runner reads distances in; a bare "make it 8" is in this unit. */
  units?: 'mi' | 'km'
  /** The runner's saved home, for "from my house". */
  home_location?: { lat: number; lng: number; name?: string } | null
  /** Where to look for named places when the runner's location isn't known: the map's centre. */
  proximity?: { lat: number; lng: number } | null
}

export interface ParsePromptResponse {
  parsed: ParsedRouteRequest
  interpretation: string
  is_route_request: boolean
  /** True when the user wants another option with otherwise unchanged parameters. */
  wants_different_route: boolean
  /** Present when the runner asked to remember (or forget) a preference. */
  remember_preferences: PreferenceUpdate | null
  /** Remembered items the runner overrode for this request only ("116th is fine today"). */
  skip_remembered: string[]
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
  /** OSM line geometry ([lng, lat]) for linear features like trails and rivers, when found. */
  lines?: [number, number][][]
}

export interface GeocodedRoad {
  name: string
  bbox: [number, number, number, number]
  sample_point: GeocodedLocation
  /** OSM way geometries ([lng, lat]) for every matching segment of the road near the start. */
  lines: [number, number][][]
}

export interface FailedGeocode {
  raw_text: string
  reason: string
}

export interface GeocodedRouteParams {
  parsed: ParsedRouteRequest
  start: GeocodedLocation | null
  /** Where a point-to-point run ends, when the runner named a destination and it was found. */
  end?: GeocodedLocation | null
  geocoded_constraints: {
    include_places: GeocodedPlace[]
    avoid_places: GeocodedPlace[]
    avoid_roads: GeocodedRoad[]
    stay_near: GeocodedPlace[]
  }
  failed_geocodes: FailedGeocode[]
  /** Set when the start is outside the map's coverage; nothing else was looked up. */
  coverage_error?: string
}

/** A stretch of path picked on the map to stay off. */
export interface AvoidedSection {
  id: string
  name: string
  /** [lng, lat] points. */
  line: [number, number][]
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
    avoid_places?: Array<{
      name: string
      location: { lat: number; lng: number; bbox?: [number, number, number, number] }
    }>
    avoid_roads?: Array<{
      name: string
      bbox: [number, number, number, number]
      lines?: [number, number][][]
    }>
    stay_near?: Array<{
      name: string
      location: { lat: number; lng: number }
      lines?: [number, number][][]
    }>
  }
  /** Destination of a point-to-point run. */
  end?: { lat: number; lng: number; name?: string } | null
  /** The runner's pace, for time estimates. */
  pace_minutes_per_mile?: number | null
  /** Unit for distances in the route's text (summary, notes, warnings). Default miles. */
  units?: 'mi' | 'km'
  /** Sections the runner marked on the map to avoid; matched by geometry, not name. */
  avoid_lines?: AvoidedSection[]
  /** Run-history cells ([row, col], see lib/run-history.ts) near the start. */
  familiar_cells?: [number, number][]
  interpretation?: string
  /** Mixed into the route seed so "try a different one" yields a new shape for the same params. */
  variation?: number
  /** Overrides the ROUTING_ENGINE env var; used by the engine comparison script. */
  engine?: RoutingEngine
}

export type RoutingEngine = 'graphhopper' | 'valhalla'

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
  engine?: RoutingEngine
  elapsed_ms?: number
  /** Engine requests repeated with a pointless detour closed off (GraphHopper). */
  detour_retries?: number
  selected_attempt?: number
  loop_attempts?: LoopAttemptDebug[]
}

export type RoutePoiType = 'traffic_signal' | 'crossing' | 'railway_crossing' | 'water' | 'restroom'

/** A point of interest along the route: something the runner stops at or for. */
export interface RoutePoi {
  type: RoutePoiType
  lat: number
  lng: number
  /** Distance from the start along the route. */
  mile: number
  name?: string
}

export interface RouteStops {
  traffic_signals: number
  /** Marked, unmarked and uncontrolled road crossings (not signalised). */
  crossings: number
  railway_crossings: number
  /** Longest stretch between any two stops (start and finish count as boundaries). */
  longest_uninterrupted_miles: number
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
  /** Crossings, water, restrooms… Only engines with that data fill it (GraphHopper). */
  pois?: RoutePoi[]
  stops?: RouteStops
  /** One-line runner-facing facts: stops, water, wind, shade, novelty. */
  highlights?: string[]
  /** Water and restrooms near the route but not on it, which the runner can add. */
  nearby_stops?: NearbyStop[]
  /** Stop types the runner asked for that this route doesn't have enough of. */
  missing_stops?: StopType[]
  /** Stops the runner added from the map, in the order added. */
  added_stops?: StopPlace[]
}

export type StopType = 'water' | 'restroom'

/** A water fountain or restroom, wherever it is. */
export interface StopPlace {
  type: StopType
  lat: number
  lng: number
  name?: string
}

/** A stop off the route: how far off, and where along the route it is closest. */
export interface NearbyStop extends StopPlace {
  /** Straight-line metres from the closest point of the route. */
  off_route_m: number
  /** Mile of that closest point. */
  mile: number
}

/** POST /api/add-stop: the route on the map with a side trip to `stop`. */
export interface AddStopRequest {
  /** The request that produced the route, as sent to /api/generate-route. */
  request: GenerateRouteRequest
  route: GeneratedRoute
  stop: StopPlace
}

export interface AddStopResponse {
  success: boolean
  route?: GeneratedRoute
  /** Length the side trip adds (negative if the new way is shorter). */
  added_miles?: number
  /** Set when the new length is outside what the runner asked for. */
  distance_note?: string
  error?: string
}

export interface GenerateRouteResponse {
  success: boolean
  route: GeneratedRoute | null
  alternatives?: GeneratedRoute[]
  /** Things to tell the runner about the request as a whole, e.g. an assumed distance. */
  notes?: string[]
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

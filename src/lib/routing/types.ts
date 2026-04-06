// === Valhalla Request Types ===

export interface ValhallaLocation {
  lat: number
  lon: number // Note: Valhalla uses "lon", not "lng"
  type?: 'break' | 'through' | 'via'
  heading?: number
  heading_tolerance?: number
}

export interface ValhallaPedestrianCostingOptions {
  walking_speed?: number // km/h (use 8-10 for running)
  walkway_factor?: number // Lower = prefer walkways more
  sidewalk_factor?: number // Lower = prefer sidewalked roads more
  alley_factor?: number
  driveway_factor?: number
  use_ferry?: number // 0-1
  use_living_streets?: number // 0-1
  use_lit?: number // 0-1, prefer lit streets
  max_hiking_difficulty?: number // 0-6
  shortest?: boolean
}

export interface ValhallaRouteRequest {
  locations: ValhallaLocation[]
  costing: 'pedestrian'
  costing_options?: {
    pedestrian?: ValhallaPedestrianCostingOptions
  }
  units?: 'miles' | 'kilometers'
  directions_options?: {
    units?: 'miles' | 'kilometers'
  }
  shape_match?: 'map_snap'
  alternates?: number // Number of alternate routes (0-2)
  exclude_locations?: ValhallaLocation[] // Locations/areas to avoid
}

// === Valhalla Response Types ===

export interface ValhallaRouteResponse {
  trip: {
    locations: ValhallaResponseLocation[]
    legs: ValhallaLeg[]
    summary: ValhallaSummary
    units: string
    status: number
    status_message: string
  }
}

export interface ValhallaResponseLocation {
  lat: number
  lon: number
  type: string
  side_of_street?: string
}

export interface ValhallaLeg {
  maneuvers: ValhallaManeuver[]
  shape: string // Encoded polyline (6-digit precision)
  summary: ValhallaSummary
}

export interface ValhallaSummary {
  length: number // In the requested units
  time: number // Seconds
  min_lat: number
  min_lon: number
  max_lat: number
  max_lon: number
  has_time_restrictions?: boolean
}

export interface ValhallaManeuver {
  type: number
  instruction: string
  street_names?: string[]
  length: number // Distance of this maneuver segment
  time: number
  begin_shape_index: number // Index into the decoded shape
  end_shape_index: number
  travel_mode: string
  travel_type: string // "foot"
  // These are key for surface classification:
  rough?: boolean        // Valhalla's actual field name
  rough_surface?: boolean // Alias kept for compatibility
  gate?: boolean
  toll_booth?: boolean
}

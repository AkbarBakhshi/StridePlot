export type SurfaceType = 'trail' | 'sidewalk' | 'residential' | 'primary_road' | 'highway'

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

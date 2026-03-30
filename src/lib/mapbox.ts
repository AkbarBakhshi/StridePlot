export const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? ''

export const MAP_STYLES = {
  outdoors: 'mapbox://styles/mapbox/outdoors-v12',
  satellite: 'mapbox://styles/mapbox/satellite-streets-v12',
} as const

export type MapStyle = keyof typeof MAP_STYLES

export const SURFACE_COLORS: Record<string, string> = {
  trail: '#22c55e',
  greenway: '#4ade80',
  sidewalk: '#3b82f6',
  residential: '#14b8a6',
  residential_quiet: '#06b6d4',
  primary_road: '#f97316',
  highway: '#ef4444',
}

export const DEFAULT_CENTER: [number, number] = [-86.2616, 39.9501]
export const DEFAULT_ZOOM = 13

export const MILE_MARKER_LAYER = 'mile-markers'
export const ROUTE_SOURCE = 'route-source'
export const SEGMENT_SOURCE_PREFIX = 'segment-source-'
export const SEGMENT_LAYER_PREFIX = 'segment-layer-'

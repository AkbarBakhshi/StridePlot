import type { RoutePoiType } from './types'

/** OpenFreeMap serves Protomaps vector tiles. No key. Override to point at a self-hosted style. */
const OPENFREEMAP_STYLES = 'https://tiles.openfreemap.org/styles'

export function mapStyleUrl(dark: boolean): string {
  const override = dark
    ? process.env.NEXT_PUBLIC_MAP_STYLE_DARK
    : process.env.NEXT_PUBLIC_MAP_STYLE_LIGHT
  if (override) return override
  return `${OPENFREEMAP_STYLES}/${dark ? 'dark' : 'liberty'}`
}

/**
 * Surface colours. Neighbouring surfaces differ in lightness as well as hue (dirt-brown trails
 * against green greenways, teal streets against violet quiet streets), and every surface but
 * two also has a pattern (SURFACE_PATTERNS), so colour is never the only cue.
 */
export const SURFACE_COLORS: Record<string, string> = {
  trail: '#92400e',
  greenway: '#22c55e',
  sidewalk: '#3b82f6',
  residential: '#14b8a6',
  residential_quiet: '#a78bfa',
  primary_road: '#f97316',
  highway: '#ef4444',
}

/** Deeper versions of the same hues, for the night basemap. */
export const SURFACE_COLORS_DARK: Record<string, string> = {
  trail: '#b45309',
  greenway: '#16a34a',
  sidewalk: '#2563eb',
  residential: '#0d9488',
  residential_quiet: '#8b5cf6',
  primary_road: '#ea580c',
  highway: '#dc2626',
}

/**
 * A light line drawn along the middle of the route over each surface's colour.
 * `dash` is in line widths (MapLibre `line-dasharray`); an empty dash is a solid centre line.
 * Greenways and residential streets, the most common, stay plain.
 */
export const SURFACE_PATTERNS: Record<string, { width: number; dash: number[]; round?: boolean; label: string }> = {
  trail: { width: 1.6, dash: [3, 2.5], label: 'dashed' },
  sidewalk: { width: 2.2, dash: [0, 2.2], round: true, label: 'dotted' },
  residential_quiet: { width: 1, dash: [], label: 'centre line' },
  primary_road: { width: 1.6, dash: [1, 1], label: 'striped' },
  highway: { width: 1.6, dash: [1, 1], label: 'striped' },
}

export function surfaceColors(dark: boolean): Record<string, string> {
  return dark ? SURFACE_COLORS_DARK : SURFACE_COLORS
}

export const SURFACE_LABELS: Record<string, string> = {
  trail: 'Trail',
  greenway: 'Greenway',
  sidewalk: 'Sidewalk',
  residential: 'Residential',
  residential_quiet: 'Quiet street',
  primary_road: 'Road',
  highway: 'Highway',
  any: 'Mixed',
}

/** POIs are drawn as icons (see lib/map-symbols.ts); colour is a second cue, not the only one. */
export const POI_COLORS: Record<RoutePoiType, string> = {
  traffic_signal: '#dc2626',
  crossing: '#d97706',
  railway_crossing: '#57534e',
  water: '#0284c7',
  restroom: '#9333ea',
}

/**
 * Where the map opens on a first visit when the browser gives no location ("lng,lat" in
 * NEXT_PUBLIC_DEFAULT_CENTER for other regions; defaults to Zionsville, IN). After that it
 * opens where the runner left it (`lib/map-view.ts`).
 */
export const DEFAULT_CENTER: [number, number] = parseCenter(process.env.NEXT_PUBLIC_DEFAULT_CENTER) ?? [-86.2616, 39.9501]

function parseCenter(value: string | undefined): [number, number] | null {
  const [lng, lat] = (value ?? '').split(',').map(Number)
  return Number.isFinite(lng) && Number.isFinite(lat) && value ? [lng, lat] : null
}
export const DEFAULT_ZOOM = 13

export const MILE_MARKER_LAYER = 'mile-markers'
export const ROUTE_SOURCE = 'route-source'
export const SEGMENT_SOURCE_PREFIX = 'segment-source-'
export const SEGMENT_LAYER_PREFIX = 'segment-layer-'

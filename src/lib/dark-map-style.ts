import type { StyleSpecification } from 'maplibre-gl'

/**
 * OpenFreeMap's dark style is nearly black on black. This is a Mapbox-style night
 * map: medium-gray roads, darker buildings, white labels. Roads stay gray so the
 * colored running route stays the brightest thing on the map.
 */
const LAND = '#1b1e27'
const WATER = '#1a3348'
const PARK = '#24302a'
const WOOD = '#1e2a24'
const BUILDING = '#2c313c'
const BUILDING_OUTLINE = '#3e4554'
const PATH = '#4a5160'
const MINOR_ROAD = '#5c6574'
const MAJOR_ROAD = '#6d7686'
const MOTORWAY = '#7a8494'
const CASING = '#3a4150'
const RAIL = '#4a5160'
const LABEL = '#f5f6f8'
const LABEL_HALO = '#12141a'

const FILL_COLOR: Record<string, string> = {
  water: WATER,
  landcover_wood: WOOD,
  landuse_park: PARK,
  landuse_residential: '#222838',
  landcover_ice_shelf: LAND,
  landcover_glacier: LAND,
  'aeroway-area': '#222838',
  road_area_pier: MINOR_ROAD,
  building: BUILDING,
}

const LINE_COLOR: Record<string, string> = {
  waterway: WATER,
  highway_path: PATH,
  highway_minor: MINOR_ROAD,
  highway_major_casing: CASING,
  highway_major_inner: MAJOR_ROAD,
  highway_major_subtle: MAJOR_ROAD,
  highway_motorway_casing: CASING,
  highway_motorway_inner: MOTORWAY,
  highway_motorway_subtle: MOTORWAY,
  railway_transit: RAIL,
  railway_minor: RAIL,
  railway: RAIL,
  railway_transit_dashline: LAND,
  railway_minor_dashline: LAND,
  railway_dashline: LAND,
  'aeroway-taxiway': MINOR_ROAD,
  'aeroway-runway-casing': CASING,
  'aeroway-runway': MAJOR_ROAD,
  road_pier: MINOR_ROAD,
  boundary_state: RAIL,
  'boundary_country_z0-4': LABEL,
  'boundary_country_z5-': LABEL,
}

interface StyleLayer {
  id: string
  type: string
  paint?: Record<string, unknown>
  layout?: Record<string, unknown>
}

/** Recolor the OpenFreeMap dark style. Other styles are returned unchanged. */
export function brightenDarkBasemap(style: StyleSpecification): StyleSpecification {
  const next = structuredClone(style) as StyleSpecification
  for (const layer of next.layers as StyleLayer[]) {
    if (layer.type === 'background') {
      setPaint(layer, 'background-color', LAND)
      continue
    }
    if (layer.type === 'fill') {
      const fill = FILL_COLOR[layer.id]
      if (fill) setPaint(layer, 'fill-color', fill)
      if (layer.id === 'building') setPaint(layer, 'fill-outline-color', BUILDING_OUTLINE)
      // The dark sprite has no wood hatch, and a missing image keeps the style from settling.
      if (layer.id === 'landcover_wood' && layer.paint) delete layer.paint['fill-pattern']
      continue
    }
    if (layer.type === 'line') {
      const line = LINE_COLOR[layer.id]
      if (line) setPaint(layer, 'line-color', line)
      continue
    }
    if (layer.type === 'symbol' && hasText(layer)) {
      setPaint(layer, 'text-color', LABEL)
      setPaint(layer, 'text-halo-color', LABEL_HALO)
      setPaint(layer, 'text-halo-width', 1.25)
      setPaint(layer, 'text-opacity', 1)
    }
  }
  return next
}

const DEFAULT_DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark'
let brightened: Promise<StyleSpecification> | null = null

/** Light styles pass through. The default dark style is fetched once and recolored. */
export function resolveMapStyle(url: string): Promise<string | StyleSpecification> {
  if (url !== DEFAULT_DARK_STYLE) return Promise.resolve(url)
  brightened ??= fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`dark style ${response.status}`)
      return response.json() as Promise<StyleSpecification>
    })
    .then(brightenDarkBasemap)
    .catch((error) => {
      brightened = null
      throw error
    })
  return brightened
}

function setPaint(layer: StyleLayer, key: string, value: unknown) {
  layer.paint = { ...layer.paint, [key]: value }
}

function hasText(layer: StyleLayer): boolean {
  return layer.layout?.['text-field'] != null || layer.paint?.['text-color'] != null
}

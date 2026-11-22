/**
 * Where the map was last looking, kept in this browser so a reload opens there. Separate from
 * the chat session (`runner-route-session`) so "new conversation" doesn't move the map.
 */

export const MAP_VIEW_KEY = 'runner-route-map-view'

export interface MapView {
  /** [lng, lat], as MapLibre takes it. */
  center: [number, number]
  zoom: number
  /**
   * The route options the map had framed when the view was saved. A reload showing the same
   * options keeps this view instead of framing them again.
   */
  frameKey?: string | null
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** A stored view, or null when it is missing or not a real place on the map. */
export function parseMapView(raw: string | null): MapView | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<MapView>
    const [lng, lat] = Array.isArray(value.center) ? value.center : []
    if (!isNumber(lng) || !isNumber(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null
    if (!isNumber(value.zoom) || value.zoom < 0 || value.zoom > 24) return null
    return { center: [lng, lat], zoom: value.zoom, frameKey: typeof value.frameKey === 'string' ? value.frameKey : null }
  } catch {
    return null
  }
}

export function loadMapView(): MapView | null {
  try {
    return parseMapView(localStorage.getItem(MAP_VIEW_KEY))
  } catch {
    // Storage blocked (private mode, site data off): open on the default.
    return null
  }
}

export function saveMapView(view: MapView): void {
  try {
    const [lng, lat] = view.center
    // ~1 m and a tenth of a zoom step are more than a reload can show.
    const rounded = { center: [+lng.toFixed(5), +lat.toFixed(5)], zoom: +view.zoom.toFixed(2), frameKey: view.frameKey ?? null }
    localStorage.setItem(MAP_VIEW_KEY, JSON.stringify(rounded))
  } catch {
    // Nothing to do: the next visit opens on the default.
  }
}

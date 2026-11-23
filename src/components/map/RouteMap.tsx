'use client'

import { useEffect, useRef, useState } from 'react'
import { Layers, X } from 'lucide-react'
import { useTheme } from 'next-themes'
import type {
  ExpressionSpecification,
  Map as MapLibreMap,
  MapLayerMouseEvent,
  MapMouseEvent,
  Marker,
  Popup,
} from 'maplibre-gl'
import type { AddStopResponse, AvoidedSection, LiveRoute, RoutePoiType, StopPlace } from '@/lib/types'
import { surfaceColors, SURFACE_LABELS, SURFACE_PATTERNS, DEFAULT_CENTER, DEFAULT_ZOOM } from '@/lib/mapbox'
import { ensurePoiImages, poiIconUrl, POI_TYPES } from '@/lib/map-symbols'
import { resolveMapStyle } from '@/lib/dark-map-style'
import { surfaceLinesFromFeatures } from '@/lib/surface-line'
import { useProfileStore } from '@/lib/profile-store'
import { formatDistance, formatMarker, KM_PER_MILE, type DistanceUnit } from '@/lib/units'
import { loadMapView, saveMapView } from '@/lib/map-view'
import { locateErrorMessage, type LocateNotice } from '@/lib/location'
import { useAppStore } from '@/lib/store'
import { createLocateControl, userDotElement } from './locate-control'

const POI_SOURCE_ID = 'route-pois-source'
const POI_MAJOR_LAYER_ID = 'route-pois-major'
const POI_CROSSINGS_LAYER_ID = 'route-pois-crossings'
const POI_LAYER_IDS = [POI_CROSSINGS_LAYER_ID, POI_MAJOR_LAYER_ID]
/** Water and restrooms near the route that the runner can add. Shares the POI prefix, so clicks on it are for it. */
const NEARBY_SOURCE_ID = 'route-pois-nearby-source'
const NEARBY_LAYER_ID = 'route-pois-nearby'
const NO_NEARBY_STOPS: NonNullable<LiveRoute['nearby_stops']> = []

/** "490 ft" or "150 m" off the route. */
function offRoute(meters: number, unit: DistanceUnit): string {
  return unit === 'km' ? `${Math.round(meters / 10) * 10} m` : `${Math.round((meters * 3.28084) / 10) * 10} ft`
}

const POI_LABELS: Record<RoutePoiType, string> = {
  traffic_signal: 'Traffic light',
  crossing: 'Road crossing',
  railway_crossing: 'Railway crossing',
  water: 'Water',
  restroom: 'Restroom',
}
const AVOIDED_SOURCE_ID = 'avoided-sections-source'
const AVOIDED_LAYER_ID = 'avoided-sections-layer'
const NO_SECTIONS: AvoidedSection[] = []

type LayerListener = {
  event: 'mouseenter' | 'mouseleave' | 'mousemove' | 'click'
  layerId: string
  handler: (e: MapLayerMouseEvent) => void
}

interface Props {
  route: LiveRoute | null
  mapStyle: string
  onMapReady?: (map: MapLibreMap) => void
  avoidedSections?: AvoidedSection[]
  /** Called when the runner picks "Avoid this section" on a route segment. */
  onAvoidSection?: (section: AvoidedSection) => void
  /** Pixels at the bottom of the map hidden by other UI (the mobile sheet); routes are framed above it. */
  bottomInset?: number
  /** Pixels at the left of the map hidden by a floating panel; routes are framed beside it and the legend moves right. */
  leftInset?: number
  /**
   * Phones: the legend starts as a small "Legend" button above the bottom sheet (`bottomInset`)
   * and opens on tap, so it neither fills the small map nor hides under the sheet.
   */
  compactLegend?: boolean
  /** No legend at all, e.g. while the phone's sheet covers nearly the whole map. */
  hideLegend?: boolean
  /** Every option on offer; the ones not selected are drawn faintly and can be clicked. */
  alternatives?: LiveRoute[]
  onSelectAlternative?: (routeId: string) => void
  /** A start the runner picked on the map. */
  pinnedStart?: { lat: number; lng: number } | null
  /** Called when the runner picks "Start runs here" on an empty part of the map. */
  onPickStart?: (start: { lat: number; lng: number }) => void
  /** The button's text: "Start this run here" when picking re-plans the route on the map. */
  pickStartLabel?: string
  /** A point on the route to highlight: where the cursor is on the elevation chart. */
  hoverPoint?: { lat: number; lng: number } | null
  /** Prices a side trip to a nearby water fountain or restroom without applying it. */
  onPreviewStop?: (stop: StopPlace) => Promise<AddStopResponse>
  /** Puts a priced side trip on the route. */
  onAddStop?: (stop: StopPlace, preview: AddStopResponse) => void
}

/** A single dot the map keeps on top: add it, move it, or take it away. */
function showDot(
  map: MapLibreMap,
  id: string,
  point: { lat: number; lng: number } | null | undefined,
  paint: { color: string; radius: number }
) {
  const source = map.getSource(id) as { setData?: (data: GeoJSON.Feature) => void } | undefined
  if (!point) {
    if (map.getLayer(id)) map.removeLayer(id)
    if (source) map.removeSource(id)
    return
  }
  const data: GeoJSON.Feature = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
  }
  if (source?.setData) source.setData(data)
  else {
    map.addSource(id, { type: 'geojson', data })
    map.addLayer({
      id,
      type: 'circle',
      source: id,
      paint: {
        'circle-radius': paint.radius,
        'circle-color': paint.color,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#ffffff',
      },
    })
  }
  map.moveLayer(id)
}

const NO_ROUTES: LiveRoute[] = []
const METERS_PER_DEGREE = 111_320
const PATTERN_LAYER_PREFIX = 'route-pattern-'

/** A surface's pattern as a legend swatch: its colour, with the map's centre line or dashes on top. */
/** The other options' line in the legend: round dots, as drawn on the map. */
function OptionSwatch({ color }: { color: string }) {
  return (
    <svg width="22" height="8" viewBox="0 0 22 8" aria-hidden className="shrink-0">
      <line x1="3" y1="4" x2="19" y2="4" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray="0 8" />
    </svg>
  )
}

function SurfaceSwatch({ surface, color }: { surface: string; color: string }) {
  const pattern = SURFACE_PATTERNS[surface]
  const scale = pattern?.width ?? 1
  return (
    <svg width="22" height="8" viewBox="0 0 22 8" aria-hidden className="shrink-0">
      <line x1="2" y1="4" x2="20" y2="4" stroke={color} strokeWidth="5" strokeLinecap="round" />
      {pattern && (
        <line
          x1="3"
          y1="4"
          x2="19"
          y2="4"
          stroke="#ffffff"
          strokeOpacity="0.95"
          strokeWidth={pattern.width}
          strokeLinecap={pattern.round ? 'round' : 'butt'}
          strokeDasharray={pattern.dash.length > 0 ? pattern.dash.map((d) => Math.max(d * scale, 0.01)).join(' ') : undefined}
        />
      )}
    </svg>
  )
}

/** A point at each whole mile (or kilometre) along the route, as [lng, lat] with its number. */
function mileMarkers(route: LiveRoute, unit: DistanceUnit): Array<{ coordinates: [number, number]; mile: number }> {
  const points: number[][] = []
  for (const feature of route.geojson.features) {
    if (feature.geometry.type === 'LineString') points.push(...feature.geometry.coordinates)
  }
  if (points.length < 2) return []
  const along = [0]
  for (let i = 1; i < points.length; i++) {
    const [lng1, lat1] = points[i - 1]
    const [lng2, lat2] = points[i]
    along.push(
      along[i - 1] +
        Math.hypot((lat2 - lat1) * METERS_PER_DEGREE, (lng2 - lng1) * METERS_PER_DEGREE * Math.cos((lat1 * Math.PI) / 180))
    )
  }
  const total = along[along.length - 1]
  if (total === 0) return []
  const markers: Array<{ coordinates: [number, number]; mile: number }> = []
  let i = 1
  const step = unit === 'km' ? 1 / KM_PER_MILE : 1
  // The last marker is left out when it sits on top of the finish.
  for (let mile = 1; mile * step <= route.distance_miles - 0.15; mile++) {
    const target = ((mile * step) / route.distance_miles) * total
    while (i < along.length - 1 && along[i] < target) i++
    const t = along[i] > along[i - 1] ? (target - along[i - 1]) / (along[i] - along[i - 1]) : 0
    markers.push({
      mile,
      coordinates: [
        points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t,
        points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t,
      ],
    })
  }
  return markers
}

const FIT_PADDING = 60
/** A sheet height change smaller than this (a longer prompt) doesn't move the map. */
const SHEET_REFIT_PX = 40
/** The sheet animates for 300 ms; frame once it has settled. */
/** How close the map opens on the runner's location: a few streets each way. */
const LOCATED_ZOOM = 14
/** How close the location button zooms: a street or two each way (never out from closer). */
const LOCATE_ZOOM = 15
/** How long a location message stays up. */
const LOCATE_NOTICE_MS = 20_000
const SHEET_SETTLE_MS = 350

export function RouteMap({
  route,
  mapStyle,
  onMapReady,
  avoidedSections = NO_SECTIONS,
  onAvoidSection,
  bottomInset = 0,
  leftInset = 0,
  compactLegend = false,
  hideLegend = false,
  alternatives = NO_ROUTES,
  onSelectAlternative,
  pinnedStart,
  onPickStart,
  pickStartLabel = 'Start runs here',
  hoverPoint,
  onPreviewStop,
  onAddStop,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  /** The same map as state, so listeners attached to it are attached again if it is ever recreated. */
  const [mapInstance, setMapInstance] = useState<MapLibreMap | null>(null)
  const popupRef = useRef<Popup | null>(null)
  const sectionPopupRef = useRef<Popup | null>(null)
  const onAvoidSectionRef = useRef(onAvoidSection)
  // Read when a route is framed; a change on its own shouldn't redraw the route.
  const bottomInsetRef = useRef(bottomInset)
  const leftInsetRef = useRef(leftInset)
  /** What was last framed, so it can be framed again when a panel beside the map comes or goes. */
  const framedBboxRef = useRef<[number, number, number, number] | null>(null)
  /** The bottom inset the route was last framed for. */
  const fittedBottomRef = useRef(bottomInset)
  const onSelectAlternativeRef = useRef(onSelectAlternative)
  const onPickStartRef = useRef(onPickStart)
  const pickStartLabelRef = useRef(pickStartLabel)
  const onPreviewStopRef = useRef(onPreviewStop)
  const onAddStopRef = useRef(onAddStop)
  /** Bumped on each stop clicked, so a slow answer for an earlier one is dropped. */
  const previewTokenRef = useRef(0)
  /** The runner's choice in the legend; until they make one, nearby stops show when a requested stop is missing. */
  const [nearbyChoice, setNearbyChoice] = useState<boolean | null>(null)
  const nearbyStops = route?.nearby_stops ?? NO_NEARBY_STOPS
  const [legendOpen, setLegendOpen] = useState(false)
  const pick = compactLegend ? 'tap' : 'click'
  const showNearby = nearbyStops.length > 0 && (nearbyChoice ?? (route?.missing_stops?.length ?? 0) > 0)
  /** The route last framed, so picking another option of the same request doesn't move the map. */
  const framedRef = useRef<string | null>(null)
  const appliedStyleRef = useRef<string | null>(null)
  const layerListenersRef = useRef<LayerListener[]>([])
  const [isLoaded, setIsLoaded] = useState(false)
  /** Why the location button couldn't find the runner, shown over the map for a while. */
  const [locateNotice, setLocateNotice] = useState<LocateNotice | null>(null)
  /** The notice's "How to turn it on" steps are showing; it stays up while they are. */
  const [locateHelpOpen, setLocateHelpOpen] = useState(false)
  /** The blue dot, drawn wherever the map or the chat last found the runner. */
  const userDotRef = useRef<Marker | null>(null)
  const userLocation = useAppStore((s) => s.userLocation)
  /**
   * Bumped each time a style finishes loading. A new style drops every layer the app added;
   * a cached one can load before React renders the map as hidden, so `isLoaded` alone may
   * never change and the route would not be drawn again.
   */
  const [styleVersion, setStyleVersion] = useState(0)
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const colors = surfaceColors(dark)
  const units = useProfileStore((s) => s.units)

  useEffect(() => {
    onAvoidSectionRef.current = onAvoidSection
  }, [onAvoidSection])

  useEffect(() => {
    bottomInsetRef.current = bottomInset
    leftInsetRef.current = leftInset
  }, [bottomInset, leftInset])

  // A panel beside the map came or went (desktop chat ↔ map focus): the map has a new size
  // and the route a new space to sit in, so frame it again.
  useEffect(() => {
    const map = mapInstance
    if (!map || !isLoaded) return
    const frame = requestAnimationFrame(() => {
      map.resize()
      const bbox = framedBboxRef.current
      if (!bbox) return
      map.fitBounds(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        {
          padding: {
            top: FIT_PADDING,
            left: FIT_PADDING + leftInset,
            right: FIT_PADDING,
            bottom: FIT_PADDING + bottomInsetRef.current,
          },
          duration: 500,
        }
      )
    })
    return () => cancelAnimationFrame(frame)
    // Only when the inset changes; the route's own changes are framed where it is drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftInset])

  // The phone's sheet settled at a noticeably different height (opened, closed): frame the route
  // in the part of the map left above it. Waits for the sheet's animation to end.
  useEffect(() => {
    const map = mapInstance
    if (!map || !isLoaded || Math.abs(bottomInset - fittedBottomRef.current) < SHEET_REFIT_PX) return
    const timer = setTimeout(() => {
      fittedBottomRef.current = bottomInset
      const bbox = framedBboxRef.current
      // With the sheet over most of the map there's no room to frame anything.
      if (!bbox || bottomInset > map.getContainer().clientHeight * 0.75) return
      map.fitBounds(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        {
          padding: {
            top: FIT_PADDING,
            left: FIT_PADDING + leftInsetRef.current,
            right: FIT_PADDING,
            bottom: FIT_PADDING + bottomInset,
          },
          duration: 500,
        }
      )
    }, SHEET_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [bottomInset, mapInstance, isLoaded])

  useEffect(() => {
    onSelectAlternativeRef.current = onSelectAlternative
  }, [onSelectAlternative])

  useEffect(() => {
    onPickStartRef.current = onPickStart
    pickStartLabelRef.current = pickStartLabel
  }, [onPickStart, pickStartLabel])

  useEffect(() => {
    onPreviewStopRef.current = onPreviewStop
    onAddStopRef.current = onAddStop
  }, [onPreviewStop, onAddStop])

  // A click on the bare map offers to start runs there.
  useEffect(() => {
    const map = mapInstance
    if (!map || !isLoaded) return
    const offerStart = (e: MapMouseEvent) => {
      if (!onPickStartRef.current || !sectionPopupRef.current) return
      const onRoute = map
        .queryRenderedFeatures(e.point)
        .some((f) => /^(segment-layer-|alt-route-|route-pois-)/.test(f.layer.id))
      if (onRoute) return
      const { lat, lng } = e.lngLat
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = pickStartLabelRef.current
      button.className = 'rounded-md bg-green-600 px-2 py-1 text-xs font-medium text-white hover:bg-green-700'
      button.addEventListener('click', () => {
        sectionPopupRef.current?.remove()
        onPickStartRef.current?.({ lat, lng })
      })
      sectionPopupRef.current.setLngLat(e.lngLat).setDOMContent(button).addTo(map)
    }
    map.on('click', offerStart)
    return () => {
      map.off('click', offerStart)
    }
  }, [mapInstance, isLoaded])

  // Dots kept above the route: the pinned start, and the elevation chart's cursor.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isLoaded) return
    showDot(map, 'pinned-start', pinnedStart, { color: '#16a34a', radius: 7 })
    showDot(map, 'hover-point', hoverPoint, { color: '#f59e0b', radius: 6 })
  }, [pinnedStart, hoverPoint, isLoaded, styleVersion, route, alternatives, avoidedSections, dark])

  // Active surfaces from breakdown (percent > 0)
  const activeSurfaces = route
    ? Object.entries(route.surface_breakdown ?? {})
        .filter(([, v]) => v.miles > 0)
        .sort((a, b) => b[1].miles - a[1].miles)
        .map(([surface]) => surface)
    : []

  // Drawn when the route on the map is one of several options (see the alternatives layer).
  const otherOptions =
    route && alternatives.some((option) => option.id === route.id) ? alternatives.length - 1 : 0
  const poiTypes = POI_TYPES.filter((type) => route?.pois?.some((poi) => poi.type === type))
  // Drawn once in the browser (this component never renders on the server).
  const [poiIcons] = useState(() =>
    Object.fromEntries(POI_TYPES.map((type) => [type, typeof document === 'undefined' ? '' : poiIconUrl(type)]))
  )

  // Initialize map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    let cancelled = false

    import('maplibre-gl').then(async (maplibre) => {
      const style = await resolveMapStyle(mapStyle).catch(() => mapStyle)
      if (cancelled || !containerRef.current) return

      // The bundled worker URL is resolved next to the library chunk, which Next does not emit.
      maplibre.setWorkerUrl(`/maplibre-gl-worker?v=${maplibre.getVersion()}`)

      // Open where the runner last left the map; the same route options as then keep that view
      // instead of being framed again.
      const saved = loadMapView()
      if (saved?.frameKey) framedRef.current = saved.frameKey
      const map = new maplibre.Map({
        container: containerRef.current,
        style,
        center: saved?.center ?? DEFAULT_CENTER,
        zoom: saved?.zoom ?? DEFAULT_ZOOM,
        attributionControl: false,
      })
      map.on('moveend', () => {
        const { lng, lat } = map.getCenter()
        saveMapView({ center: [lng, lat], zoom: map.getZoom(), frameKey: framedRef.current })
      })

      map.addControl(
        new maplibre.NavigationControl({ showCompass: false }),
        'top-right'
      )

      userDotRef.current = new maplibre.Marker({ element: userDotElement() })
      // Shared with the chat, so "from my current location" starts here without asking again.
      const foundRunner = (lng: number, lat: number) =>
        useAppStore.getState().setUserLocation({ lat, lng, name: null, at: Date.now() })
      // Puts the runner in the middle of the map they can see: above the phone's sheet, beside
      // the desktop's panel. A sheet over most of the map leaves no room, so it is ignored then.
      const visibleCentre = (): [number, number] => {
        const bottom = bottomInsetRef.current
        return [leftInsetRef.current / 2, bottom < map.getContainer().clientHeight * 0.75 ? -bottom / 2 : 0]
      }
      // "Show my location": asks the browser (which prompts the first time), then flies there.
      map.addControl(
        createLocateControl((button) => {
          if (!navigator.geolocation) return setLocateNotice(locateErrorMessage('unsupported'))
          // Always ask: Safari can report "denied" from the permissions API after the runner has
          // allowed it (until a reload, or while iOS's own setting is off). Only a failed request
          // says it is blocked, and `locateErrorMessage` then says how to allow it.
          setLocateNotice(null)
          setLocateHelpOpen(false)
          button.classList.add('is-locating')
          navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
              button.classList.remove('is-locating')
              foundRunner(coords.longitude, coords.latitude)
              if (mapRef.current !== map) return
              map.flyTo({
                center: [coords.longitude, coords.latitude],
                offset: visibleCentre(),
                zoom: Math.max(map.getZoom(), LOCATE_ZOOM),
                duration: 1200,
              })
            },
            (error) => {
              button.classList.remove('is-locating')
              setLocateNotice(locateErrorMessage(error.code))
            },
            { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }
          )
        }),
        'top-right'
      )
      map.addControl(
        new maplibre.AttributionControl({ compact: true }),
        'bottom-right'
      )

      installRoutePopupTheme()
      // Hover labels, for a mouse. Hidden on touch screens (globals.css), where a tap would leave
      // one up with nothing to close it; taps open the click popups instead.
      popupRef.current = new maplibre.Popup({
        className: 'route-popup route-hover-popup',
        closeButton: false,
        closeOnClick: false,
      })
      sectionPopupRef.current = new maplibre.Popup({
        className: 'route-popup',
        closeButton: true,
        closeOnClick: true,
        maxWidth: '240px',
      })

      appliedStyleRef.current = mapStyle

      const reveal = () => {
        ensureRouteArrowImage(map)
        ensurePoiImages(map)
        setIsLoaded(true)
        setStyleVersion((v) => v + 1)
      }
      // `load` waits for every tile. A style swap can finish without firing it again.
      map.on('style.load', reveal)
      map.on('load', () => {
        reveal()
        onMapReady?.(map)
        // Every load asks for the runner's location: the browser shows its prompt until they
        // answer, and once allowed the dot shows and "from my current location" needs no wait.
        // Only a first visit moves the map there, and not once they've moved it or a route has
        // been framed: the answer can take a few seconds.
        if (typeof navigator === 'undefined' || !navigator.geolocation) return
        // Moves the runner makes by hand; resizing and framing a route move the map too.
        let moved = false
        const onMoveStart = (event: { originalEvent?: unknown }) => {
          if (!event.originalEvent) return
          moved = true
          map.off('movestart', onMoveStart)
        }
        map.on('movestart', onMoveStart)
        navigator.geolocation.getCurrentPosition(
          ({ coords }) => {
            foundRunner(coords.longitude, coords.latitude)
            if (mapRef.current !== map) return
            if (saved || moved || framedRef.current) return
            map.easeTo({
              center: [coords.longitude, coords.latitude],
              offset: visibleCentre(),
              zoom: LOCATED_ZOOM,
              duration: 800,
            })
          },
          () => {
            // Declined or unavailable: nothing to say until the runner taps the location button.
          },
          { timeout: 15000, maximumAge: 10 * 60 * 1000 }
        )
      })
      // A style object can finish loading inside the constructor, before these listeners exist.
      if (map.isStyleLoaded()) reveal()

      mapRef.current = map
      setMapInstance(map)
    })

    return () => {
      cancelled = true
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
      userDotRef.current = null
      setMapInstance(null)
      setIsLoaded(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Update style
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isLoaded) return
    if (appliedStyleRef.current === mapStyle) return

    appliedStyleRef.current = mapStyle
    // Hiding the map changes isLoaded, which re-runs this effect; that must not cancel the
    // switch it started. Only a newer style does (appliedStyleRef moves on).
    const requested = mapStyle
    setIsLoaded(false)
    resolveMapStyle(mapStyle)
      .catch(() => mapStyle)
      .then((style) => {
        if (appliedStyleRef.current !== requested || mapRef.current !== map) return
        let revealed = false
        const reveal = () => {
          if (revealed) return
          revealed = true
          ensureRouteArrowImage(map)
          ensurePoiImages(map)
          setIsLoaded(true)
          setStyleVersion((v) => v + 1)
        }
        // Right after setStyle the map still reports the old style as loaded, so drawing then
        // would put the route on the style being replaced. Wait for the new one.
        map.once('style.load', reveal)
        map.once('idle', reveal)
        map.setStyle(style, { diff: false })
      })
  }, [mapStyle, isLoaded])

  // Render route
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isLoaded) return

    for (const { event, layerId, handler } of layerListenersRef.current) map.off(event, layerId, handler)
    layerListenersRef.current = []
    const listen = (event: LayerListener['event'], layerId: string, handler: LayerListener['handler']) => {
      map.on(event, layerId, handler)
      layerListenersRef.current.push({ event, layerId, handler })
    }
    sectionPopupRef.current?.remove()

    // Clear all previous route layers then sources.
    // Scan the live style rather than using a hardcoded count — the number of
    // segments can exceed any fixed limit when routes have many maneuvers.
    const style = map.getStyle()
    const layerIds = (style?.layers ?? []).map((l) => l.id)
    layerIds.forEach((id) => {
      if (
        id.startsWith('segment-layer-') ||
        id.startsWith('route-surface-') ||
        id.startsWith('alt-route-') ||
        id.startsWith(PATTERN_LAYER_PREFIX) ||
        id === 'mile-markers-text' ||
        id === 'mile-markers-layer' ||
        id === 'start-dot' ||
        id === 'route-arrows-layer' ||
        id === AVOIDED_LAYER_ID ||
        id === NEARBY_LAYER_ID ||
        POI_LAYER_IDS.includes(id)
      ) {
        if (map.getLayer(id)) map.removeLayer(id)
      }
    })
    const sourceIds = Object.keys(style?.sources ?? {})
    sourceIds.forEach((id) => {
      if (
        id.startsWith('segment-source-') ||
        id === 'segment-source-all' ||
        id.startsWith('route-surface-') ||
        id.startsWith('alt-route-') ||
        id === 'mile-markers-source' ||
        id === 'start-source' ||
        id === 'route-arrows-source' ||
        id === AVOIDED_SOURCE_ID ||
        id === NEARBY_SOURCE_ID ||
        id === POI_SOURCE_ID
      ) {
        if (map.getSource(id)) map.removeSource(id)
      }
    })

    if (avoidedSections.length > 0) {
      map.addSource(AVOIDED_SOURCE_ID, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: avoidedSections.map((section) => ({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: section.line },
            properties: { name: section.name },
          })),
        },
      })
      map.addLayer({
        id: AVOIDED_LAYER_ID,
        type: 'line',
        source: AVOIDED_SOURCE_ID,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#dc2626', 'line-width': 3, 'line-opacity': 0.8, 'line-dasharray': [1.5, 1.5] },
      })
    }

    if (!route) return

    const features = route.geojson?.features ?? []
    if (features.length === 0) return

    // The other options, faint and underneath, so they can be compared and picked on the map.
    alternatives.forEach((option, index) => {
      if (option.id === route.id) return
      const coordinates = option.geojson.features.flatMap((f) =>
        f.geometry.type === 'LineString' ? f.geometry.coordinates : []
      )
      if (coordinates.length < 2) return
      const sourceId = `alt-route-source-${index}`
      map.addSource(sourceId, {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } },
      })
      // Round dots: unlike a solid grey line they can't be taken for a road, and unlike red
      // dashes (sections marked to avoid) they don't read as a closure. Dash lengths are in
      // line widths, so [0, 2] with round caps is a dot every two widths.
      map.addLayer({
        id: `alt-route-layer-${index}`,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': dark ? '#e7e5e4' : '#a8a29e',
          'line-width': 4,
          'line-opacity': dark ? 0.85 : 0.9,
          'line-dasharray': [0, 2],
        },
      })
      const hitId = `alt-route-hit-${index}`
      map.addLayer({
        id: hitId,
        type: 'line',
        source: sourceId,
        paint: { 'line-color': '#000000', 'line-width': 14, 'line-opacity': 0 },
      })
      const label = document.createElement('div')
      label.textContent = `Option ${index + 1} · ${formatDistance(option.distance_miles, units)} — click to select`
      listen('mouseenter', hitId, (e) => {
        map.getCanvas().style.cursor = 'pointer'
        if (!sectionPopupRef.current?.isOpen()) popupRef.current?.setLngLat(e.lngLat).setDOMContent(label).addTo(map)
      })
      listen('mouseleave', hitId, () => {
        map.getCanvas().style.cursor = ''
        popupRef.current?.remove()
      })
      listen('click', hitId, (e) => {
        // The selected route is drawn on top: a click that lands on it is for it.
        const onSelected = map
          .queryRenderedFeatures(e.point)
          .some((f) => f.layer.id.startsWith('segment-layer-'))
        if (!onSelected) onSelectAlternativeRef.current?.(option.id)
      })
    })

    // One line for the whole route. Separate layers per segment let a later
    // segment's round cap paint over the previous segment, so a short sidewalk
    // or crossing showed the neighboring color.
    surfaceLinesFromFeatures(features, colors).forEach((line, index) => {
      const sourceId = `route-surface-source-${index}`
      map.addSource(sourceId, {
        type: 'geojson',
        lineMetrics: true,
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: line.coordinates },
        },
      })
      map.addLayer({
        id: `route-surface-casing-${index}`,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': dark ? '#0c0e14' : '#1c1917',
          'line-width': dark ? 7 : 6,
          'line-opacity': dark ? 0.95 : 0.3,
        },
      })
      map.addLayer({
        id: `route-surface-layer-${index}`,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-width': 4, 'line-gradient': line.gradient as ExpressionSpecification },
      })
    })

    // One source and one wide invisible layer take hover and taps for every segment.
    const hitLayerId = 'segment-layer-hit'
    map.addSource('segment-source-all', {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: features.flatMap((feature, index) =>
          feature.geometry.type === 'LineString'
            ? [
                {
                  type: 'Feature' as const,
                  geometry: feature.geometry,
                  properties: {
                    index,
                    name: (feature.properties?.name as string) ?? '',
                    surface: (feature.properties?.surface_type as string) ?? 'residential',
                  },
                },
              ]
            : []
        ),
      },
    })
    // Each surface's pattern down the middle of the line, so surfaces differ by more than colour.
    for (const [surface, pattern] of Object.entries(SURFACE_PATTERNS)) {
      if (!features.some((f) => f.properties?.surface_type === surface)) continue
      map.addLayer({
        id: `${PATTERN_LAYER_PREFIX}${surface}`,
        type: 'line',
        source: 'segment-source-all',
        filter: ['==', ['get', 'surface'], surface],
        layout: { 'line-join': 'round', 'line-cap': pattern.round ? 'round' : 'butt' },
        paint: {
          'line-color': '#ffffff',
          'line-opacity': 0.95,
          'line-width': pattern.width,
          ...(pattern.dash.length > 0 ? { 'line-dasharray': pattern.dash } : {}),
        },
      })
    }
    map.addLayer({
      id: hitLayerId,
      type: 'line',
      source: 'segment-source-all',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#000000', 'line-width': 16, 'line-opacity': 0 },
    })
    const segmentAt = (e: MapLayerMouseEvent) => {
      const properties = e.features?.[0]?.properties
      if (!properties) return null
      const surface = String(properties.surface ?? 'residential')
      return {
        index: Number(properties.index),
        name: String(properties.name ?? ''),
        surfaceLabel: SURFACE_LABELS[surface] ?? surface.replace(/_/g, ' '),
      }
    }
    listen('mousemove', hitLayerId, (e) => {
      const segment = segmentAt(e)
      map.getCanvas().style.cursor = 'pointer'
      if (!segment || !popupRef.current || sectionPopupRef.current?.isOpen()) return
      popupRef.current.setLngLat(e.lngLat).setDOMContent(segmentLabel(segment.name, segment.surfaceLabel)).addTo(map)
    })
    listen('mouseleave', hitLayerId, () => {
      map.getCanvas().style.cursor = ''
      popupRef.current?.remove()
    })
    listen('click', hitLayerId, (e) => {
      const segment = segmentAt(e)
      if (!segment || !sectionPopupRef.current || !onAvoidSectionRef.current) return
      // A tap on a water, restroom or crossing dot is for the dot.
      if (map.queryRenderedFeatures(e.point).some((f) => [...POI_LAYER_IDS, NEARBY_LAYER_ID].includes(f.layer.id))) return
      popupRef.current?.remove()
      const { name, surfaceLabel } = segment
      const geometry = features[segment.index]?.geometry
      if (geometry?.type !== 'LineString') return
      const content = segmentLabel(name, surfaceLabel)
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Avoid this section'
      button.className =
        'mt-2 w-full rounded-md bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700'
      button.addEventListener('click', () => {
        sectionPopupRef.current?.remove()
        onAvoidSectionRef.current?.({
          id: Math.random().toString(36).slice(2, 10),
          name: name && name !== 'Unnamed' ? name : `an unnamed ${surfaceLabel || 'path'}`,
          line: geometry.coordinates as [number, number][],
        })
      })
      content.appendChild(button)
      sectionPopupRef.current.setLngLat(e.lngLat).setDOMContent(content).addTo(map)
    })

    // Directional arrows overlay — combined LineString from all features
    const allCoords: number[][] = []
    for (const feature of features) {
      if (feature.geometry.type === 'LineString') {
        allCoords.push(...feature.geometry.coordinates)
      }
    }
    if (allCoords.length > 1) {
      map.addSource('route-arrows-source', {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: allCoords },
          properties: {},
        },
      })
      if (map.hasImage('route-arrow')) {
        map.addLayer({
          id: 'route-arrows-layer',
          type: 'symbol',
          source: 'route-arrows-source',
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 80,
            'icon-image': 'route-arrow',
            'icon-size': 1.4,
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
        })
      }
    }

    if (route.pois && route.pois.length > 0) {
      map.addSource(POI_SOURCE_ID, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: route.pois.map((poi) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [poi.lng, poi.lat] },
            properties: {
              type: poi.type,
              label: `${POI_LABELS[poi.type]}${poi.name ? `: ${poi.name}` : ''} · ${formatMarker(poi.mile, units)}`,
            },
          })),
        },
      })
      // Icons, not plain dots: each type has its own glyph (lib/map-symbols.ts).
      const icon: ExpressionSpecification = ['concat', 'poi-', ['get', 'type']]
      // Plain crossings are frequent; only show them once zoomed in.
      map.addLayer({
        id: POI_CROSSINGS_LAYER_ID,
        type: 'symbol',
        source: POI_SOURCE_ID,
        minzoom: 14.5,
        filter: ['==', ['get', 'type'], 'crossing'],
        layout: { 'icon-image': icon, 'icon-size': 0.6, 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      })
      map.addLayer({
        id: POI_MAJOR_LAYER_ID,
        type: 'symbol',
        source: POI_SOURCE_ID,
        filter: ['!=', ['get', 'type'], 'crossing'],
        layout: {
          'icon-image': icon,
          'icon-size': ['match', ['get', 'type'], 'water', 1, 'restroom', 1, 0.8],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      })

      for (const layerId of POI_LAYER_IDS) {
        // Touch screens have no hover: a tap opens the same label.
        listen('click', layerId, (e) => {
          const label = e.features?.[0]?.properties?.label
          if (!label || !sectionPopupRef.current) return
          e.originalEvent.stopPropagation()
          popupRef.current?.remove()
          const content = document.createElement('strong')
          content.textContent = String(label)
          sectionPopupRef.current.setLngLat(e.lngLat).setDOMContent(content).addTo(map)
        })
        listen('mouseenter', layerId, (e) => {
          map.getCanvas().style.cursor = 'pointer'
          const label = e.features?.[0]?.properties?.label
          if (label && popupRef.current) {
            popupRef.current.setLngLat(e.lngLat).setText(String(label)).addTo(map)
          }
        })
        listen('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = ''
          popupRef.current?.remove()
        })
      }
    }

    if (showNearby) {
      map.addSource(NEARBY_SOURCE_ID, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: nearbyStops.map((stop) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [stop.lng, stop.lat] },
            properties: {
              ...stop,
              label: `${POI_LABELS[stop.type]}${stop.name ? `: ${stop.name}` : ''} · ${offRoute(stop.off_route_m, units)} off the route`,
            },
          })),
        },
      })
      // Faded, so they read as "could add" next to the stops the route passes.
      map.addLayer({
        id: NEARBY_LAYER_ID,
        type: 'symbol',
        source: NEARBY_SOURCE_ID,
        layout: {
          'icon-image': ['concat', 'poi-', ['get', 'type']],
          'icon-size': 0.85,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-opacity': 0.6 },
      })
      listen('mouseenter', NEARBY_LAYER_ID, (e) => {
        map.getCanvas().style.cursor = 'pointer'
        const label = e.features?.[0]?.properties?.label
        if (label && popupRef.current && !sectionPopupRef.current?.isOpen()) {
          popupRef.current.setLngLat(e.lngLat).setText(`${label} — click to add`).addTo(map)
        }
      })
      listen('mouseleave', NEARBY_LAYER_ID, () => {
        map.getCanvas().style.cursor = ''
        popupRef.current?.remove()
      })
      listen('click', NEARBY_LAYER_ID, (e) => {
        const props = e.features?.[0]?.properties
        if (!props || !sectionPopupRef.current) return
        e.originalEvent.stopPropagation()
        popupRef.current?.remove()
        const stop: StopPlace = {
          type: props.type === 'water' ? 'water' : 'restroom',
          lat: Number(props.lat),
          lng: Number(props.lng),
          ...(props.name ? { name: String(props.name) } : {}),
        }
        const content = document.createElement('div')
        content.className = 'max-w-[15rem] text-sm'
        const title = document.createElement('strong')
        title.textContent = `${POI_LABELS[stop.type]}${stop.name ? `: ${stop.name}` : ''}`
        const where = document.createElement('div')
        where.className = 'text-xs opacity-70'
        where.textContent = `${offRoute(Number(props.off_route_m), units)} off the route, near ${formatMarker(Number(props.mile), units)}`
        const status = document.createElement('div')
        status.className = 'mt-1.5 text-xs'
        status.setAttribute('role', 'status')
        status.textContent = onPreviewStopRef.current ? 'Working out the detour…' : 'Stops can be added to routes planned in this chat.'
        content.append(title, where, status)
        sectionPopupRef.current.setLngLat([stop.lng, stop.lat]).setDOMContent(content).addTo(map)

        const token = ++previewTokenRef.current
        onPreviewStopRef.current?.(stop).then((preview) => {
          if (token !== previewTokenRef.current || !sectionPopupRef.current?.isOpen()) return
          if (!preview.success || !preview.route) {
            status.textContent = preview.error ?? "I couldn't find a way there from the route."
            return
          }
          const change = preview.added_miles ?? 0
          status.textContent = `${change >= 0 ? '+' : '−'}${formatDistance(Math.abs(change), units)} → ${formatDistance(preview.route.distance_miles, units)} total`
          if (preview.distance_note) {
            const note = document.createElement('div')
            note.className = 'mt-1 rounded bg-amber-100 px-1.5 py-1 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100'
            note.textContent = `That's ${preview.distance_note.replace(/^[^,]+, /, '')}.`
            content.append(note)
          }
          const button = document.createElement('button')
          button.type = 'button'
          button.textContent = 'Add to route'
          button.className = 'mt-2 w-full rounded-md bg-green-600 px-2 py-1 text-xs font-medium text-white hover:bg-green-700'
          button.addEventListener('click', () => {
            sectionPopupRef.current?.remove()
            onAddStopRef.current?.(stop, preview)
          })
          content.append(button)
        })
      })
    }

    const markers = mileMarkers(route, units)
    if (markers.length > 0) {
      map.addSource('mile-markers-source', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: markers.map((marker) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: marker.coordinates },
            properties: { mile: String(marker.mile) },
          })),
        },
      })
      map.addLayer({
        id: 'mile-markers-layer',
        type: 'circle',
        source: 'mile-markers-source',
        paint: {
          'circle-radius': 8,
          'circle-color': dark ? '#1c1917' : '#ffffff',
          'circle-stroke-width': 1.5,
          'circle-stroke-color': dark ? '#e7e5e4' : '#44403c',
        },
      })
      map.addLayer({
        id: 'mile-markers-text',
        type: 'symbol',
        source: 'mile-markers-source',
        layout: {
          'text-field': ['get', 'mile'],
          'text-size': 10,
          'text-font': ['Noto Sans Bold'],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': dark ? '#fafaf9' : '#1c1917' },
      })
    }

    // Start/end pulsing dot — first coord of first feature
    const firstFeature = features[0]
    if (firstFeature?.geometry.type === 'LineString') {
      const startCoord = firstFeature.geometry.coordinates[0] as [number, number]
      map.addSource('start-source', {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: startCoord },
          properties: {},
        },
      })
      map.addLayer({
        id: 'start-dot',
        type: 'circle',
        source: 'start-source',
        paint: {
          'circle-radius': 8,
          'circle-color': '#22c55e',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      })
    }

    // The route's layers were just added above the pin and the chart cursor; put those back on top.
    for (const id of ['pinned-start', 'hover-point']) {
      if (map.getLayer(id)) map.moveLayer(id)
    }

    // Fit bounds using bbox — over every option, once per request, so choosing between
    // them doesn't move the map.
    const shown = alternatives.some((option) => option.id === route.id) ? alternatives : [route]
    // A route with stops added keeps its option's id before the '+', so adding one doesn't move the map.
    const frameKey = shown.map((option) => option.id.split('+')[0]).join('|')
    const bbox: [number, number, number, number] = [
      Math.min(...shown.map((option) => option.bbox[0])),
      Math.min(...shown.map((option) => option.bbox[1])),
      Math.max(...shown.map((option) => option.bbox[2])),
      Math.max(...shown.map((option) => option.bbox[3])),
    ]
    if (
      framedRef.current !== frameKey &&
      bbox &&
      bbox.length >= 4 &&
      bbox.every((x) => typeof x === 'number' && Number.isFinite(x))
    ) {
      try {
        framedRef.current = frameKey
        framedBboxRef.current = bbox
        fittedBottomRef.current = bottomInsetRef.current
        map.fitBounds(
          [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[3]],
          ],
          {
            padding: {
              top: FIT_PADDING,
              left: FIT_PADDING + leftInsetRef.current,
              right: FIT_PADDING,
              bottom: FIT_PADDING + bottomInsetRef.current,
            },
            duration: 800,
          }
        )
      } catch {
        // style not ready or invalid bounds — map still shows segments
      }
    }

    return () => {
      for (const { event, layerId, handler } of layerListenersRef.current) map.off(event, layerId, handler)
      layerListenersRef.current = []
    }
  }, [route, alternatives, avoidedSections, isLoaded, styleVersion, dark, colors, units, showNearby, nearbyStops])

  // The blue dot follows the shared location, whether the map or a chat request found it.
  useEffect(() => {
    const map = mapInstance
    const dot = userDotRef.current
    if (!map || !dot || !userLocation) return
    dot.setLngLat([userLocation.lng, userLocation.lat]).addTo(map)
  }, [mapInstance, userLocation])

  useEffect(() => {
    if (!locateNotice || locateHelpOpen) return
    const timer = setTimeout(() => setLocateNotice(null), LOCATE_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [locateNotice, locateHelpOpen])

  return (
    <div className="relative h-full w-full">
      {locateNotice && (
        <div
          role="status"
          className="absolute top-14 z-20 flex w-max max-w-[min(24rem,calc(100%-1.5rem))] -translate-x-1/2 items-start gap-2 rounded-lg bg-white px-3 py-2 text-sm text-stone-800 shadow-lg ring-1 ring-stone-200 dark:bg-stone-900 dark:text-stone-100 dark:ring-stone-700"
          // Centred on the part of the map not under a side panel.
          style={{ left: `calc(50% + ${leftInset / 2}px)` }}
        >
          <div className="min-w-0 flex-1">
            <p>
              {locateNotice.text}
              {locateNotice.help && !locateHelpOpen && (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={() => setLocateHelpOpen(true)}
                    className="font-medium text-green-700 underline underline-offset-2 dark:text-green-400"
                  >
                    How to turn it on
                  </button>
                </>
              )}
            </p>
            {locateNotice.help && locateHelpOpen && (
              <p className="mt-1 text-stone-600 dark:text-stone-300">{locateNotice.help}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setLocateNotice(null)
              setLocateHelpOpen(false)
            }}
            aria-label="Dismiss"
            className="-mr-1 rounded p-0.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {!isLoaded && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-stone-100 dark:bg-stone-900">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-stone-300 border-t-green-600" />
        </div>
      )}
      <div
        ref={containerRef}
        className="h-full w-full transition-opacity duration-500"
        style={{ opacity: isLoaded ? 1 : 0 }}
        aria-label="Route map"
      />
      {activeSurfaces.length > 0 && !hideLegend && compactLegend && !legendOpen && (
        <button
          type="button"
          onClick={() => setLegendOpen(true)}
          aria-expanded={false}
          className="absolute z-10 flex items-center gap-1.5 rounded-full border border-white/20 bg-black/60 px-3 py-1.5 text-xs font-medium text-white/90 backdrop-blur-sm transition-[bottom] duration-300"
          // Beside whatever covers the map: above the bottom sheet, or right of a phone's side panel.
          style={{ left: leftInset + 8, bottom: bottomInset + 12 }}
        >
          <Layers className="h-3.5 w-3.5" aria-hidden />
          Legend
          {showNearby && <span className="text-white/60">· nearby stops on</span>}
        </button>
      )}
      {activeSurfaces.length > 0 && !hideLegend && (!compactLegend || legendOpen) && (
        <div
          role="group"
          aria-label="Map legend"
          className="absolute z-10 max-h-[45dvh] overflow-y-auto rounded-lg border border-white/20 bg-black/60 px-3 py-2 backdrop-blur-sm"
          // With a panel over the left of the map, the legend moves to the other side; on a phone
          // it sits above the bottom sheet.
          style={
            compactLegend
              ? { left: leftInset + 8, bottom: bottomInset + 12 }
              : { ...(leftInset > 0 ? { right: 8 } : { left: 8 }), bottom: 32 }
          }
        >
          {compactLegend && (
            <button
              type="button"
              onClick={() => setLegendOpen(false)}
              aria-label="Close the legend"
              aria-expanded
              className="absolute right-1.5 top-1.5 rounded-full p-1 text-white/70 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <p className="mb-1.5 pr-6 text-[0.7rem] font-semibold uppercase tracking-wider text-white/70">Surface</p>
          <ul className="space-y-1">
            {activeSurfaces.map((surface) => (
              <li key={surface} className="flex items-center gap-2">
                <SurfaceSwatch surface={surface} color={colors[surface] ?? '#888'} />
                <span className="text-xs text-white/90">
                  {SURFACE_LABELS[surface] ?? surface}
                  {SURFACE_PATTERNS[surface] && <span className="sr-only"> ({SURFACE_PATTERNS[surface].label})</span>}
                </span>
              </li>
            ))}
          </ul>
          {otherOptions > 0 && (
            <div className="mt-1 flex items-center gap-2">
              <OptionSwatch color={dark ? '#e7e5e4' : '#a8a29e'} />
              <span className="text-xs text-white/90">
                Other option{otherOptions === 1 ? '' : 's'}
                <span className="text-white/60"> · {pick} to pick</span>
              </span>
            </div>
          )}
          {nearbyStops.length > 0 && (
            <button
              type="button"
              aria-pressed={showNearby}
              onClick={() => setNearbyChoice(!showNearby)}
              className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-md border border-white/20 px-2 py-1 text-left text-xs text-white/90 hover:bg-white/10"
            >
              <span>
                {showNearby ? 'Hide' : 'Show'} nearby water &amp; restrooms ({nearbyStops.length})
              </span>
            </button>
          )}
          {showNearby && (
            <p className="mt-1 max-w-48 text-[0.7rem] leading-snug text-white/70">
              Faded icons are off the route. {compactLegend ? 'Tap' : 'Click'} one to add it.
            </p>
          )}
          {poiTypes.length > 0 && (
            <>
              <p className="mb-1.5 mt-2.5 text-[0.7rem] font-semibold uppercase tracking-wider text-white/70">
                Along the way
              </p>
              <ul className="space-y-1">
                {poiTypes.map((type) => (
                  <li key={type} className="flex items-center gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a canvas-drawn data URL */}
                    <img src={poiIcons[type]} alt="" width={14} height={14} className="shrink-0" />
                    <span className="text-xs text-white/90">{POI_LABELS[type]}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** MapLibre popup chrome is white. Injected here so an open tab picks it up without a cached stylesheet. */
function installRoutePopupTheme() {
  if (document.getElementById('route-popup-theme')) return
  const style = document.createElement('style')
  style.id = 'route-popup-theme'
  style.textContent = `
    html.dark .route-popup .maplibregl-popup-content {
      background: var(--popover);
      color: var(--popover-foreground);
    }
    html.dark .route-popup .maplibregl-popup-close-button {
      color: var(--muted-foreground);
    }
    html.dark .route-popup .maplibregl-popup-close-button:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
    html.dark .route-popup.maplibregl-popup-anchor-top .maplibregl-popup-tip,
    html.dark .route-popup.maplibregl-popup-anchor-top-left .maplibregl-popup-tip,
    html.dark .route-popup.maplibregl-popup-anchor-top-right .maplibregl-popup-tip {
      border-bottom-color: var(--popover);
    }
    html.dark .route-popup.maplibregl-popup-anchor-bottom .maplibregl-popup-tip,
    html.dark .route-popup.maplibregl-popup-anchor-bottom-left .maplibregl-popup-tip,
    html.dark .route-popup.maplibregl-popup-anchor-bottom-right .maplibregl-popup-tip {
      border-top-color: var(--popover);
    }
    html.dark .route-popup.maplibregl-popup-anchor-left .maplibregl-popup-tip {
      border-right-color: var(--popover);
    }
    html.dark .route-popup.maplibregl-popup-anchor-right .maplibregl-popup-tip {
      border-left-color: var(--popover);
    }
  `
  document.head.appendChild(style)
}

function segmentLabel(name: string, surface: string): HTMLDivElement {
  const container = document.createElement('div')
  const named = name.trim() !== '' && name.trim().toLowerCase() !== 'unnamed'
  if (!named) {
    const type = document.createElement('strong')
    type.className = 'capitalize'
    type.textContent = surface
    container.append(type)
    return container
  }
  const title = document.createElement('strong')
  title.textContent = name
  const detail = document.createElement('div')
  detail.className = 'text-xs capitalize opacity-70'
  detail.textContent = surface
  container.append(title, detail)
  return container
}

function ensureRouteArrowImage(map: MapLibreMap) {
  if (map.hasImage('route-arrow')) return

  const canvas = document.createElement('canvas')
  canvas.width = 10
  canvas.height = 10
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  ctx.beginPath()
  ctx.moveTo(1, 2)
  ctx.lineTo(9, 5)
  ctx.lineTo(1, 8)
  ctx.closePath()
  ctx.fill()

  const imgData = ctx.getImageData(0, 0, 10, 10)
  map.addImage('route-arrow', {
    width: imgData.width,
    height: imgData.height,
    data: new Uint8Array(imgData.data.buffer),
  })
}

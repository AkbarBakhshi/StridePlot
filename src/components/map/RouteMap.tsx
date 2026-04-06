'use client'

import { useEffect, useRef, useState } from 'react'
import type { MapLayerMouseEvent } from 'mapbox-gl'
import type mapboxgl from 'mapbox-gl'
import type { LiveRoute } from '@/lib/types'
import { SURFACE_COLORS, DEFAULT_CENTER, DEFAULT_ZOOM } from '@/lib/mapbox'

const SURFACE_LABELS: Record<string, string> = {
  trail: 'Trail',
  greenway: 'Greenway',
  sidewalk: 'Sidewalk',
  residential: 'Residential',
  residential_quiet: 'Quiet street',
  primary_road: 'Road',
  highway: 'Highway',
  any: 'Mixed',
}

interface Props {
  route: LiveRoute | null
  mapStyle: string
  onMapReady?: (map: mapboxgl.Map) => void
}

export function RouteMap({ route, mapStyle, onMapReady }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<mapboxgl.Map | null>(null)
  const popupRef = useRef<mapboxgl.Popup | null>(null)
  const appliedStyleRef = useRef<string | null>(null)
  const segmentListenersRef = useRef<
    Array<{ layerId: string; onEnter: (e: MapLayerMouseEvent) => void; onLeave: () => void }>
  >([])
  const [isLoaded, setIsLoaded] = useState(false)

  // Active surfaces from breakdown (percent > 0)
  const activeSurfaces = route
    ? Object.entries(route.surface_breakdown ?? {})
        .filter(([, v]) => v.miles > 0)
        .sort((a, b) => b[1].miles - a[1].miles)
        .map(([surface]) => surface)
    : []

  // Initialize map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    let cancelled = false

    import('mapbox-gl').then((mapboxgl) => {
      if (cancelled || !containerRef.current) return

      mapboxgl.default.accessToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? ''

      const map = new mapboxgl.default.Map({
        container: containerRef.current,
        style: mapStyle,
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        attributionControl: false,
      })

      map.addControl(
        new mapboxgl.default.NavigationControl({ showCompass: false }),
        'top-right'
      )
      map.addControl(
        new mapboxgl.default.AttributionControl({ compact: true }),
        'bottom-right'
      )

      popupRef.current = new mapboxgl.default.Popup({
        closeButton: false,
        closeOnClick: false,
      })

      appliedStyleRef.current = mapStyle

      map.on('load', () => {
        ensureRouteArrowImage(map)
        setIsLoaded(true)
        onMapReady?.(map)
      })

      mapRef.current = map
    })

    return () => {
      cancelled = true
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Update style
  useEffect(() => {
    if (!mapRef.current || !isLoaded) return

    const map = mapRef.current
    if (appliedStyleRef.current === mapStyle) return

    appliedStyleRef.current = mapStyle
    setIsLoaded(false)
    map.once('style.load', () => {
      ensureRouteArrowImage(map)
      setIsLoaded(true)
    })
    map.setStyle(mapStyle)
  }, [mapStyle, isLoaded])

  // Render route
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isLoaded) return

    for (const { layerId, onEnter, onLeave } of segmentListenersRef.current) {
      map.off('mouseenter', layerId, onEnter)
      map.off('mouseleave', layerId, onLeave)
    }
    segmentListenersRef.current = []

    // Clear all previous route layers then sources.
    // Scan the live style rather than using a hardcoded count — the number of
    // segments can exceed any fixed limit when routes have many maneuvers.
    const style = map.getStyle()
    const layerIds = (style?.layers ?? []).map((l) => l.id)
    layerIds.forEach((id) => {
      if (
        id.startsWith('segment-layer-') ||
        id === 'mile-markers-layer' ||
        id === 'start-dot' ||
        id === 'route-arrows-layer'
      ) {
        if (map.getLayer(id)) map.removeLayer(id)
      }
    })
    const sourceIds = Object.keys(style?.sources ?? {})
    sourceIds.forEach((id) => {
      if (
        id.startsWith('segment-source-') ||
        id === 'mile-markers-source' ||
        id === 'start-source' ||
        id === 'route-arrows-source'
      ) {
        if (map.getSource(id)) map.removeSource(id)
      }
    })

    if (!route) return

    const features = route.geojson?.features ?? []
    if (features.length === 0) return

    // Add each GeoJSON feature as a separate source/layer
    features.forEach((feature, i) => {
      if (feature.geometry.type !== 'LineString') return

      const sourceId = `segment-source-${i}`
      const layerId = `segment-layer-${i}`
      const surface = (feature.properties?.surface_type as string) ?? 'residential'
      const name = (feature.properties?.name as string) ?? ''
      const color = SURFACE_COLORS[surface] ?? '#22c55e'

      map.addSource(sourceId, {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: feature.geometry,
          properties: { name, surface },
        },
      })

      // Casing (dark outline for contrast)
      map.addLayer({
        id: `${layerId}-casing`,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1c1917', 'line-width': 6, 'line-opacity': 0.3 },
      })

      map.addLayer({
        id: layerId,
        type: 'line',
        source: sourceId,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': color, 'line-width': 4 },
      })

      // Hover tooltip (handlers registered once per layer; cleared when route changes)
      const onEnter = (e: MapLayerMouseEvent) => {
        map.getCanvas().style.cursor = 'pointer'
        const props = e.features?.[0]?.properties as
          | { name?: string; surface?: string }
          | undefined
        if (props && popupRef.current) {
          const surfaceLabel = String(props.surface ?? '')
            .replace(/_/g, ' ')
          popupRef.current
            .setLngLat(e.lngLat)
            .setHTML(
              `<strong>${String(props.name ?? '')}</strong><br/><small>${surfaceLabel}</small>`
            )
            .addTo(map)
        }
      }
      const onLeave = () => {
        map.getCanvas().style.cursor = ''
        popupRef.current?.remove()
      }
      map.on('mouseenter', layerId, onEnter)
      map.on('mouseleave', layerId, onLeave)
      segmentListenersRef.current.push({ layerId, onEnter, onLeave })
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

    // Fit bounds using bbox
    const bbox = route.bbox
    if (
      bbox &&
      bbox.length >= 4 &&
      bbox.every((x) => typeof x === 'number' && Number.isFinite(x))
    ) {
      try {
        map.fitBounds(
          [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[3]],
          ],
          { padding: 60, duration: 800 }
        )
      } catch {
        // style not ready or invalid bounds — map still shows segments
      }
    }

    return () => {
      for (const { layerId, onEnter, onLeave } of segmentListenersRef.current) {
        map.off('mouseenter', layerId, onEnter)
        map.off('mouseleave', layerId, onLeave)
      }
      segmentListenersRef.current = []
    }
  }, [route, isLoaded])

  return (
    <div className="relative h-full w-full">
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
      {activeSurfaces.length > 0 && (
        <div className="absolute bottom-8 left-2 z-10 rounded-lg border border-white/20 bg-black/60 px-3 py-2 backdrop-blur-sm">
          <p className="mb-1.5 text-[0.6rem] font-semibold uppercase tracking-widest text-white/50">
            Surface
          </p>
          <ul className="space-y-1">
            {activeSurfaces.map((surface) => (
              <li key={surface} className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: SURFACE_COLORS[surface] ?? '#888' }}
                />
                <span className="text-xs text-white/90">
                  {SURFACE_LABELS[surface] ?? surface}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function ensureRouteArrowImage(map: mapboxgl.Map) {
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

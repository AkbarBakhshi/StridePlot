'use client'

import { useEffect, useRef, useState } from 'react'
import type mapboxgl from 'mapbox-gl'
import type { RouteResponse, SurfaceType } from '@/lib/types'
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
  route: RouteResponse | null
  mapStyle: string
  onMapReady?: (map: mapboxgl.Map) => void
}

export function RouteMap({ route, mapStyle, onMapReady }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<mapboxgl.Map | null>(null)
  const popupRef = useRef<mapboxgl.Popup | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)

  const activeSurfaces: SurfaceType[] = route
    ? [...new Set(route.segments.map((s) => s.surface_type))]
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

      // Try to geolocate
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (!route) {
              map.flyTo({
                center: [pos.coords.longitude, pos.coords.latitude],
                zoom: DEFAULT_ZOOM,
                duration: 600,
              })
            }
          },
          () => {
            /* ignore — use default center */
          }
        )
      }

      map.on('load', () => {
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
    mapRef.current.setStyle(mapStyle)
  }, [mapStyle, isLoaded])

  // Render route
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isLoaded) return

    // Clear previous route layers/sources
    const existing = map.getStyle()?.layers ?? []
    existing.forEach((l) => {
      if (
        l.id.startsWith('segment-layer-') ||
        l.id === 'mile-markers-layer' ||
        l.id === 'start-dot'
      ) {
        if (map.getLayer(l.id)) map.removeLayer(l.id)
      }
    })
    ;['mile-markers-source', 'start-source'].forEach((id) => {
      if (map.getSource(id)) map.removeSource(id)
    })
    // Remove segment sources
    for (let i = 0; i < 20; i++) {
      const sid = `segment-source-${i}`
      if (map.getSource(sid)) {
        if (map.getLayer(`segment-layer-${i}-casing`)) map.removeLayer(`segment-layer-${i}-casing`)
        if (map.getLayer(`segment-layer-${i}`)) map.removeLayer(`segment-layer-${i}`)
        map.removeSource(sid)
      }
    }

    if (!route) return

    // Add segment layers
    route.segments.forEach((seg, i) => {
      const sourceId = `segment-source-${i}`
      const layerId = `segment-layer-${i}`
      const color = SURFACE_COLORS[seg.surface_type] ?? '#22c55e'

      map.addSource(sourceId, {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: seg.geometry,
          properties: { name: seg.name, surface: seg.surface_type },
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

      // Hover tooltip
      map.on('mouseenter', layerId, (e) => {
        map.getCanvas().style.cursor = 'pointer'
        const props = e.features?.[0]?.properties as
          | { name: string; surface: string }
          | undefined
        if (props && popupRef.current) {
          popupRef.current
            .setLngLat(e.lngLat)
            .setHTML(
              `<strong>${props.name}</strong><br/><small>${props.surface.replace('_', ' ')}</small>`
            )
            .addTo(map)
        }
      })
      map.on('mouseleave', layerId, () => {
        map.getCanvas().style.cursor = ''
        popupRef.current?.remove()
      })
    })

    // Start/end pulsing dot
    const startCoord = route.geometry.coordinates[0] as [number, number]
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

    // Fit bounds
    const coords = route.geometry.coordinates as [number, number][]
    const lngs = coords.map((c) => c[0])
    const lats = coords.map((c) => c[1])
    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: 60, duration: 800 }
    )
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

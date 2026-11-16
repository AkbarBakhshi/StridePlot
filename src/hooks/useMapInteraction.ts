import { useRef, useCallback } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'

export function useMapInteraction() {
  const mapRef = useRef<MapLibreMap | null>(null)

  const flyToRoute = useCallback((coordinates: [number, number][]) => {
    if (!mapRef.current || coordinates.length === 0) return

    const lngs = coordinates.map((c) => c[0])
    const lats = coordinates.map((c) => c[1])

    mapRef.current.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: 60, duration: 800 }
    )
  }, [])

  const flyToLocation = useCallback((lng: number, lat: number, zoom = 13) => {
    mapRef.current?.flyTo({ center: [lng, lat], zoom, duration: 600 })
  }, [])

  return { mapRef, flyToRoute, flyToLocation }
}

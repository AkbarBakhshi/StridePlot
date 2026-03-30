import type { RouteResponse } from './types'

export function generateGPX(route: RouteResponse): string {
  const now = new Date().toISOString()
  const trackName = `RunRoute: ${route.distance_miles}mi`

  const trackpoints = route.geometry.coordinates
    .map((coord, i) => {
      const [lng, lat] = coord
      // Interpolate elevation from profile
      const distanceFraction = i / (route.geometry.coordinates.length - 1)
      const distanceMiles = distanceFraction * route.distance_miles
      const elevationFt = interpolateElevation(distanceMiles, route)
      const elevationM = elevationFt * 0.3048

      return `    <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">
      <ele>${elevationM.toFixed(1)}</ele>
    </trkpt>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="RunRoute" xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${trackName}</name>
    <time>${now}</time>
  </metadata>
  <trk>
    <name>${trackName}</name>
    <desc>${route.summary}</desc>
    <trkseg>
${trackpoints}
    </trkseg>
  </trk>
</gpx>`
}

function interpolateElevation(distanceMiles: number, route: RouteResponse): number {
  const profile = route.elevation_profile
  if (profile.length === 0) return 0

  for (let i = 0; i < profile.length - 1; i++) {
    const a = profile[i]
    const b = profile[i + 1]
    if (distanceMiles >= a.distance_miles && distanceMiles <= b.distance_miles) {
      const t = (distanceMiles - a.distance_miles) / (b.distance_miles - a.distance_miles)
      return a.elevation_ft + t * (b.elevation_ft - a.elevation_ft)
    }
  }

  return profile[profile.length - 1].elevation_ft
}

export function downloadGPX(route: RouteResponse): void {
  const gpx = generateGPX(route)
  const blob = new Blob([gpx], { type: 'application/gpx+xml' })
  const url = URL.createObjectURL(blob)
  const date = new Date().toISOString().split('T')[0]
  const filename = `runroute-${route.distance_miles}mi-${date}.gpx`

  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

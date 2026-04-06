import type { LiveRoute, ElevationProfile } from './types'

export function generateGPX(route: LiveRoute): string {
  const now = new Date().toISOString()
  const trackName = `Routaly: ${route.distance_miles}mi`

  // Collect all coordinates from all GeoJSON features (already [lng, lat])
  const allCoords: [number, number][] = []
  for (const feature of route.geojson.features) {
    if (feature.geometry.type === 'LineString') {
      for (const coord of feature.geometry.coordinates) {
        allCoords.push(coord as [number, number])
      }
    }
  }

  const trackpoints = allCoords
    .map((coord, i) => {
      const [lng, lat] = coord
      const distanceFraction = i / Math.max(allCoords.length - 1, 1)
      const distanceMiles = distanceFraction * route.distance_miles
      const elevationFt = interpolateElevation(distanceMiles, route.elevation_profile)
      const elevationM = elevationFt * 0.3048

      return `    <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">
      <ele>${elevationM.toFixed(1)}</ele>
    </trkpt>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Routaly" xmlns="http://www.topografix.com/GPX/1/1"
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

function interpolateElevation(
  distanceMiles: number,
  elevationProfile: ElevationProfile | undefined
): number {
  if (!elevationProfile || elevationProfile.points.length === 0) return 800

  const profile = elevationProfile.points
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

export function downloadGPX(route: LiveRoute): void {
  const gpx = generateGPX(route)
  const blob = new Blob([gpx], { type: 'application/gpx+xml' })
  const url = URL.createObjectURL(blob)
  const date = new Date().toISOString().split('T')[0]
  const filename = `routaly-${route.distance_miles}mi-${date}.gpx`

  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

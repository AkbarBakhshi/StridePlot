import type { LiveRoute, ElevationProfile } from './types'

const METERS_PER_DEGREE = 111_320

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** The route as one [lng, lat] line. Each segment repeats the previous one's last point; keep it once. */
function routePoints(route: LiveRoute): [number, number][] {
  const points: [number, number][] = []
  for (const feature of route.geojson.features) {
    if (feature.geometry.type !== 'LineString') continue
    for (const coord of feature.geometry.coordinates) {
      const last = points[points.length - 1]
      if (last && last[0] === coord[0] && last[1] === coord[1]) continue
      points.push([coord[0], coord[1]])
    }
  }
  return points
}

/** Miles from the start to each point, scaled so the last one is the routed distance. */
function milesAlong(points: [number, number][], totalMiles: number): number[] {
  const meters = [0]
  for (let i = 1; i < points.length; i++) {
    const [lng1, lat1] = points[i - 1]
    const [lng2, lat2] = points[i]
    const step = Math.hypot(
      (lat2 - lat1) * METERS_PER_DEGREE,
      (lng2 - lng1) * METERS_PER_DEGREE * Math.cos((lat1 * Math.PI) / 180)
    )
    meters.push(meters[i - 1] + step)
  }
  const total = meters[meters.length - 1]
  return meters.map((m) => (total > 0 ? (m / total) * totalMiles : 0))
}

export function generateGPX(route: LiveRoute): string {
  const now = new Date().toISOString()
  const trackName = escapeXml(`StridePlot: ${route.distance_miles}mi`)
  const points = routePoints(route)
  const miles = milesAlong(points, route.distance_miles)
  const profile = route.elevation_profile?.points.length ? route.elevation_profile : undefined

  const trackpoints = points
    .map(([lng, lat], i) => {
      const position = `lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}"`
      if (!profile) return `    <trkpt ${position}/>`
      const elevationM = interpolateElevation(miles[i], profile) * 0.3048
      return `    <trkpt ${position}>
      <ele>${elevationM.toFixed(1)}</ele>
    </trkpt>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="StridePlot" xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${trackName}</name>
    <time>${now}</time>
  </metadata>
  <trk>
    <name>${trackName}</name>
    <desc>${escapeXml(route.summary)}</desc>
    <trkseg>
${trackpoints}
    </trkseg>
  </trk>
</gpx>`
}

/** Elevation in feet at a distance along the route, from the profile's sampled points. */
function interpolateElevation(distanceMiles: number, elevationProfile: ElevationProfile): number {
  const profile = elevationProfile.points
  if (distanceMiles <= profile[0].distance_miles) return profile[0].elevation_ft
  for (let i = 0; i < profile.length - 1; i++) {
    const a = profile[i]
    const b = profile[i + 1]
    if (distanceMiles >= a.distance_miles && distanceMiles <= b.distance_miles) {
      const span = b.distance_miles - a.distance_miles
      const t = span > 0 ? (distanceMiles - a.distance_miles) / span : 0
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
  const filename = `strideplot-${route.distance_miles}mi-${date}.gpx`

  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

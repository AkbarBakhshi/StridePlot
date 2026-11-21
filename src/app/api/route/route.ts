import { NextRequest, NextResponse } from 'next/server'
import { guardRequest, LIMITS, readJsonBody } from '@/lib/api-guard'
import { requestRoute, type RouteRequest } from '@/lib/routing/valhalla-client'
import { routeToGeoJSON, calculateSurfaceBreakdown } from '@/lib/routing/route-to-geojson'

export async function POST(request: NextRequest) {
  const limited = await guardRequest(request, LIMITS.valhallaRoute)
  if (limited) return limited
  const read = await readJsonBody<{
    waypoints?: unknown
    surface_preferences?: unknown
    elevation_preference?: unknown
    lighting_required?: unknown
    time_of_day?: unknown
    exclude_locations?: unknown
    units?: unknown
    alternates?: unknown
  }>(request, LIMITS.valhallaRoute)
  if ('response' in read) return read.response
  const body = read.body

  if (!body.waypoints || !Array.isArray(body.waypoints) || body.waypoints.length < 2) {
    return NextResponse.json(
      { success: false, error: 'At least 2 waypoints required as [lat, lng] pairs' },
      { status: 400 }
    )
  }

  try {
    const result = await requestRoute({
      waypoints: body.waypoints as [number, number][],
      surface_preferences: body.surface_preferences as RouteRequest['surface_preferences'],
      elevation_preference: body.elevation_preference as string | undefined,
      lighting_required: body.lighting_required as boolean | undefined,
      time_of_day: body.time_of_day as string | null | undefined,
      exclude_locations: body.exclude_locations as [number, number][] | undefined,
      units: (body.units as 'miles' | 'kilometers') || 'miles',
      alternates: (body.alternates as number) || 0,
    })

    const geojson = routeToGeoJSON(result)
    const surfaceBreakdown = calculateSurfaceBreakdown(result)

    return NextResponse.json({
      success: true,
      distance: result.distance,
      time_seconds: result.time_seconds,
      bbox: result.bbox,
      geojson,
      surface_breakdown: surfaceBreakdown,
      segments_count: result.segments.length,
    })
  } catch (error) {
    console.error('[route]', error)
    const message = error instanceof Error ? error.message : 'Routing failed'
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import type { ParsedRouteRequest } from '@/lib/types'
import { geocodeRouteParams } from '@/lib/geocoding/geocode-route-params'

/** Geocoding several places can take seconds when Mapbox or Overpass is slow. */
export const maxDuration = 60

export async function POST(req: NextRequest) {
  let body: { parsed: ParsedRouteRequest; home_lat?: number; home_lng?: number }

  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!body.parsed) {
    return NextResponse.json({ error: 'parsed route params are required' }, { status: 400 })
  }

  try {
    const result = await geocodeRouteParams(body.parsed, {
      home_lat: body.home_lat,
      home_lng: body.home_lng,
    })
    return NextResponse.json(result)
  } catch (err) {
    console.error('[geocode-params]', err)
    return NextResponse.json({ error: 'Geocoding failed' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { guardRequest, LIMITS, readJsonBody } from '@/lib/api-guard'
import type { ParsedRouteRequest } from '@/lib/types'
import { geocodeRouteParams } from '@/lib/geocoding/geocode-route-params'

/** Geocoding several places can take seconds when Mapbox or Overpass is slow. */
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const limited = await guardRequest(req, LIMITS.geocode)
  if (limited) return limited
  const read = await readJsonBody<{ parsed: ParsedRouteRequest; home_lat?: number; home_lng?: number }>(req, LIMITS.geocode)
  if ('response' in read) return read.response
  const body = read.body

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

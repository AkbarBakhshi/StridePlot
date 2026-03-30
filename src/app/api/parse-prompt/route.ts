import { NextRequest, NextResponse } from 'next/server'
import type { ParsePromptRequest } from '@/lib/types'
import { parseRunningPrompt } from '@/lib/parser/parse'
import { geocodeRouteParams } from '@/lib/geocoding/geocode-route-params'

export async function POST(req: NextRequest) {
  let body: ParsePromptRequest & { user_home_lat?: number; user_home_lng?: number }

  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!body.prompt || typeof body.prompt !== 'string') {
    return NextResponse.json({ error: 'prompt is required' }, { status: 400 })
  }

  try {
    const result = await parseRunningPrompt(body)

    const shouldGeocode = req.nextUrl.searchParams.get('geocode') === 'true'
    if (!shouldGeocode) {
      return NextResponse.json(result)
    }

    const geocoded = await geocodeRouteParams(result.parsed, {
      home_lat: body.user_home_lat ?? body.user_location?.lat,
      home_lng: body.user_home_lng ?? body.user_location?.lng,
    })

    return NextResponse.json({ ...result, geocoded })
  } catch (err) {
    console.error('[parse-prompt]', err)
    return NextResponse.json({ error: 'Failed to parse prompt' }, { status: 500 })
  }
}

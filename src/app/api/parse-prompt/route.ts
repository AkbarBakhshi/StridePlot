import { NextRequest, NextResponse } from 'next/server'
import type { ParsePromptRequest } from '@/lib/types'
import { parseRunningPrompt } from '@/lib/parser/parse'
import { geocodeRouteParams } from '@/lib/geocoding/geocode-route-params'
import { DEFAULT_PACE_MIN_PER_MILE, milesInMinutes, validPace } from '@/lib/pace'
import {
  applyPreferenceUpdate,
  applyStandingPreferences,
  NO_STANDING_PREFERENCES,
} from '@/lib/standing-preferences'

/** Parsing and geocoding a request, with a slow geocoder, can take several seconds. */
export const maxDuration = 60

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
    // Applied here rather than left to the model, so remembered preferences can't be dropped.
    const standing = applyPreferenceUpdate(
      body.standing_preferences ?? NO_STANDING_PREFERENCES,
      result.remember_preferences
    )
    result.parsed = applyStandingPreferences(result.parsed, standing, [
      ...(result.remember_preferences?.forget ?? []),
      ...result.skip_remembered,
    ])

    // "45 minutes" becomes a distance at the pace given now, the runner's usual pace, or an easy default.
    const pace =
      validPace(result.parsed.pace_minutes_per_mile) ?? validPace(body.pace_minutes_per_mile) ?? DEFAULT_PACE_MIN_PER_MILE
    const { distance, duration_minutes: minutes } = result.parsed
    const noDistance = !distance?.target_miles && !distance?.min_miles && !distance?.max_miles
    if (typeof minutes === 'number' && minutes > 0 && noDistance) {
      result.parsed = { ...result.parsed, distance: { target_miles: milesInMinutes(minutes, pace) } }
    }

    const shouldGeocode = req.nextUrl.searchParams.get('geocode') === 'true'
    if (!shouldGeocode) {
      return NextResponse.json(result)
    }

    const geocoded = await geocodeRouteParams(result.parsed, {
      home_lat: body.user_home_lat ?? body.user_location?.lat,
      home_lng: body.user_home_lng ?? body.user_location?.lng,
      saved_home: body.home_location ?? null,
      proximity: body.proximity ?? null,
    })

    return NextResponse.json({ ...result, geocoded })
  } catch (err) {
    console.error('[parse-prompt]', err)
    return NextResponse.json({ error: 'Failed to parse prompt' }, { status: 500 })
  }
}

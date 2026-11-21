import { NextRequest, NextResponse } from 'next/server'
import { guardRequest, LIMITS, readJsonBody } from '@/lib/api-guard'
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

/** Longer than any run description; caps what one call can send to the model. */
const MAX_PROMPT_CHARS = 1000

export async function POST(req: NextRequest) {
  const limited = await guardRequest(req, LIMITS.parse)
  if (limited) return limited
  const read = await readJsonBody<ParsePromptRequest & { user_home_lat?: number; user_home_lng?: number }>(req, LIMITS.parse)
  if ('response' in read) return read.response
  const body = read.body

  if (!body.prompt || typeof body.prompt !== 'string') {
    return NextResponse.json({ error: 'prompt is required' }, { status: 400 })
  }
  if (body.prompt.length > MAX_PROMPT_CHARS) {
    return NextResponse.json(
      { error: `Please keep a request under ${MAX_PROMPT_CHARS} characters.` },
      { status: 400 }
    )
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

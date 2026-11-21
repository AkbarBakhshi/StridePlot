import { NextRequest, NextResponse } from 'next/server'
import { guardRequest, LIMITS, readJsonBody } from '@/lib/api-guard'
import { addStopToRoute } from '@/lib/orchestrator/graphhopper-route'
import type { AddStopRequest } from '@/lib/types'

/** A side trip is a few engine calls and an evaluation; allow for a slow or cold engine. */
export const maxDuration = 60

/** The route on the map with a side trip to a water fountain or restroom the runner picked. */
export async function POST(request: NextRequest) {
  const limited = await guardRequest(request, LIMITS.addStop)
  if (limited) return limited
  const read = await readJsonBody<AddStopRequest>(request, LIMITS.addStop)
  if ('response' in read) return read.response
  const body = read.body

  const { request: original, route, stop } = body ?? {}
  if (
    !original?.parsed ||
    typeof original.start?.lat !== 'number' ||
    typeof original.start?.lng !== 'number' ||
    !route?.geojson?.features?.length ||
    typeof stop?.lat !== 'number' ||
    typeof stop?.lng !== 'number' ||
    (stop.type !== 'water' && stop.type !== 'restroom')
  ) {
    return NextResponse.json({ success: false, error: 'request, route and stop are required' }, { status: 400 })
  }

  try {
    return NextResponse.json(await addStopToRoute(body))
  } catch (error) {
    console.error('[add-stop]', error)
    return NextResponse.json({ success: false, error: "I couldn't add that stop just now. Try again." }, { status: 500 })
  }
}

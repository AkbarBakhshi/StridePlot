import { NextRequest, NextResponse } from 'next/server'
import { generateLoop } from '@/lib/orchestrator/generate-loop'
import { generateOutAndBack } from '@/lib/orchestrator/generate-out-and-back'
import type { GenerateRouteRequest } from '@/lib/types'

export async function POST(request: NextRequest) {
  let body: GenerateRouteRequest

  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 })
  }

  if (!body.start || typeof body.start.lat !== 'number' || typeof body.start.lng !== 'number') {
    return NextResponse.json(
      { success: false, error: 'start location with lat/lng is required' },
      { status: 400 }
    )
  }

  if (!body.parsed) {
    return NextResponse.json(
      { success: false, error: 'parsed route params are required' },
      { status: 400 }
    )
  }

  try {
    const isOutAndBack =
      body.parsed.route_type === 'out_and_back' ||
      (body.parsed.constraints as Record<string, unknown> | undefined)?.out_and_back === true

    const result = isOutAndBack ? await generateOutAndBack(body) : await generateLoop(body)

    return NextResponse.json(result)
  } catch (error) {
    console.error('[generate-route]', error)
    const message = error instanceof Error ? error.message : 'Route generation failed'
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

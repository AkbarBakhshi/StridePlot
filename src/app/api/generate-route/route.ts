import { NextRequest, NextResponse } from 'next/server'
import { guardRequest, LIMITS, readJsonBody } from '@/lib/api-guard'
import { generateLoop } from '@/lib/orchestrator/generate-loop'
import { generateOutAndBack } from '@/lib/orchestrator/generate-out-and-back'
import { generateWithGraphHopper } from '@/lib/orchestrator/graphhopper-route'
import { isCovered, outsideCoverageMessage } from '@/lib/coverage'
import type { GenerateRouteRequest, RoutingEngine } from '@/lib/types'

/** Planning can take up to 20 s (the Router's budget) plus parsing and geocoding. */
export const maxDuration = 60

export async function POST(request: NextRequest) {
  const limited = await guardRequest(request, LIMITS.generate)
  if (limited) return limited
  const read = await readJsonBody<GenerateRouteRequest>(request, LIMITS.generate)
  if ('response' in read) return read.response
  const body = read.body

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

  // Cheaper and clearer than letting the engine fail to snap a point it has no data for.
  if ((await isCovered(body.start.lat, body.start.lng)) === false) {
    return NextResponse.json({ success: false, route: null, iterations: 0, error: outsideCoverageMessage() })
  }
  if (body.end && (await isCovered(body.end.lat, body.end.lng)) === false) {
    return NextResponse.json({
      success: false,
      route: null,
      iterations: 0,
      error: outsideCoverageMessage(body.end.name ? `"${body.end.name}"` : 'That destination'),
    })
  }

  const engine: RoutingEngine =
    body.engine ?? (process.env.ROUTING_ENGINE === 'valhalla' ? 'valhalla' : 'graphhopper')

  try {
    if (engine === 'graphhopper') {
      return NextResponse.json(await generateWithGraphHopper(body))
    }

    const startedAt = Date.now()
    const isOutAndBack =
      body.parsed.route_type === 'out_and_back' ||
      (body.parsed.constraints as Record<string, unknown> | undefined)?.out_and_back === true

    const result = isOutAndBack ? await generateOutAndBack(body) : await generateLoop(body)
    result.debug = { ...result.debug, engine: 'valhalla', elapsed_ms: Date.now() - startedAt }

    return NextResponse.json(result)
  } catch (error) {
    console.error('[generate-route]', error)
    const message = error instanceof Error ? error.message : 'Route generation failed'
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}

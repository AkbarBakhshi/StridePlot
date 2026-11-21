import { NextRequest, NextResponse } from 'next/server'
import { guardRequest, LIMITS, readJsonBody } from '@/lib/api-guard'
import type { LiveRoute } from '@/lib/types'
import { getSharedRoute, saveSharedRoute } from '@/lib/shared-route-store'

export async function GET(request: NextRequest) {
  const limited = await guardRequest(request, LIMITS.shareRead)
  if (limited) return limited
  const id = request.nextUrl.searchParams.get('id')

  if (!id) {
    return NextResponse.json({ success: false, error: 'Missing route id' }, { status: 400 })
  }

  const route = getSharedRoute(id)
  if (!route) {
    return NextResponse.json({ success: false, error: 'Shared route not found' }, { status: 404 })
  }

  return NextResponse.json({ success: true, route })
}

export async function POST(request: NextRequest) {
  const limited = await guardRequest(request, LIMITS.shareCreate)
  if (limited) return limited
  const read = await readJsonBody<{ route?: unknown }>(request, LIMITS.shareCreate)
  if ('response' in read) return read.response
  const body = read.body

  if (!isLiveRoute(body.route)) {
    return NextResponse.json({ success: false, error: 'Invalid route payload' }, { status: 400 })
  }

  const id = saveSharedRoute(body.route)
  const url = `${request.nextUrl.origin}/?route=${encodeURIComponent(id)}`

  return NextResponse.json({ success: true, id, url })
}

function isLiveRoute(value: unknown): value is LiveRoute {
  if (!value || typeof value !== 'object') return false

  const route = value as Partial<LiveRoute>
  return (
    typeof route.id === 'string' &&
    typeof route.distance_miles === 'number' &&
    typeof route.estimated_minutes === 'number' &&
    typeof route.summary === 'string' &&
    Array.isArray(route.waypoints_used) &&
    Array.isArray(route.bbox) &&
    !!route.geojson
  )
}

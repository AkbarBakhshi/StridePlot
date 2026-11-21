import { NextRequest, NextResponse } from 'next/server'
import { guardRequest, LIMITS, readJsonBody } from '@/lib/api-guard'
import { getSharedRoute, isShareableRoute, saveSharedRoute } from '@/lib/shared-route-store'

export async function GET(request: NextRequest) {
  const limited = await guardRequest(request, LIMITS.shareRead)
  if (limited) return limited
  const id = request.nextUrl.searchParams.get('id')

  if (!id) {
    return NextResponse.json({ success: false, error: 'Missing route id' }, { status: 400 })
  }

  let route
  try {
    route = await getSharedRoute(id)
  } catch (error) {
    console.error('[shared-route] read failed', error)
    return NextResponse.json({ success: false, error: "I couldn't open that shared route just now." }, { status: 503 })
  }
  if (!route) {
    return NextResponse.json(
      { success: false, error: 'That shared route has expired or the link is incomplete.' },
      { status: 404 }
    )
  }

  return NextResponse.json({ success: true, route })
}

export async function POST(request: NextRequest) {
  const limited = await guardRequest(request, LIMITS.shareCreate)
  if (limited) return limited
  const read = await readJsonBody<{ route?: unknown }>(request, LIMITS.shareCreate)
  if ('response' in read) return read.response
  const body = read.body

  if (!isShareableRoute(body.route)) {
    return NextResponse.json({ success: false, error: 'Invalid route payload' }, { status: 400 })
  }

  let id
  try {
    id = await saveSharedRoute(body.route)
  } catch (error) {
    console.error('[shared-route] save failed', error)
    return NextResponse.json({ success: false, error: "I couldn't save a share link just now." }, { status: 503 })
  }
  const url = `${request.nextUrl.origin}/?route=${encodeURIComponent(id)}`

  return NextResponse.json({ success: true, id, url })
}

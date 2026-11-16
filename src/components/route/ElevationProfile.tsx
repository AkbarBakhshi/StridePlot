'use client'

import { useEffect, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import type { ElevationPoint, ElevationProfile } from '@/lib/types'
import { surfaceColors } from '@/lib/mapbox'
import { useAppStore } from '@/lib/store'
import { useProfileStore } from '@/lib/profile-store'
import { climbValue, formatClimb, formatMarker, formatNumber, type DistanceUnit } from '@/lib/units'

interface Props {
  profile?: ElevationProfile
  className?: string
}

const PAD = { top: 10, right: 12, bottom: 24, left: 36 }
const HEIGHT = 120
/** A flat route shouldn't be drawn as mountains: the chart spans at least this much. */
const MIN_RANGE_FT = 100

/** The longest unbroken climb: where it starts and ends, and how much it rises. */
function biggestClimb(points: ElevationPoint[]): { from: number; to: number; rise: number } | null {
  let best: { from: number; to: number; rise: number } | null = null
  let start = 0
  for (let i = 1; i <= points.length; i++) {
    // A climb ends where the route starts to drop by more than GPS noise.
    const ends = i === points.length || points[i].elevation_ft < points[i - 1].elevation_ft - 3
    if (!ends) continue
    const rise = points[i - 1].elevation_ft - points[start].elevation_ft
    if (rise > 0 && (!best || rise > best.rise)) {
      best = { from: points[start].distance_miles, to: points[i - 1].distance_miles, rise }
    }
    start = i
  }
  return best
}

/** The chart in words, for screen readers. */
export function describeProfile(profile: ElevationProfile, unit: DistanceUnit): string {
  const climb = biggestClimb(profile.points)
  const range = `Elevation ranges from ${formatClimb(profile.min_elevation_ft, unit)} to ${formatClimb(profile.max_elevation_ft, unit)}, with ${formatClimb(profile.total_gain_ft, unit)} of climbing in all.`
  if (!climb || climb.rise < 10) return `${range} The route is essentially flat.`
  return `${range} The biggest climb rises ${formatClimb(climb.rise, unit)} from ${formatMarker(climb.from, unit)} to ${formatMarker(climb.to, unit)}.`
}

export function ElevationProfile({ profile, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const colors = surfaceColors(dark)
  const setHoverPoint = useAppStore((s) => s.setHoverPoint)
  const units = useProfileStore((s) => s.units)
  const [width, setWidth] = useState(0)
  const [cursor, setCursor] = useState<{ x: number; point: ElevationPoint; grade: number | null } | null>(null)

  // Redraw when the card changes width.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => () => setHoverPoint(null), [setHoverPoint])

  useEffect(() => {
    const canvas = canvasRef.current
    const points = profile?.points
    if (!canvas || !points || points.length < 2 || width === 0) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio ?? 1
    canvas.width = width * dpr
    canvas.height = HEIGHT * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, HEIGHT)

    const chartW = width - PAD.left - PAD.right
    const chartH = HEIGHT - PAD.top - PAD.bottom
    const elevations = points.map((p) => p.elevation_ft)
    const low = Math.min(...elevations)
    const high = Math.max(...elevations)
    const spare = Math.max(20, (MIN_RANGE_FT - (high - low)) / 2)
    const minElev = low - spare
    const maxElev = high + spare
    const maxDist = points[points.length - 1].distance_miles

    const toX = (d: number) => PAD.left + (d / maxDist) * chartW
    const toY = (e: number) => PAD.top + chartH - ((e - minElev) / (maxElev - minElev)) * chartH

    // Fill under the line
    ctx.beginPath()
    ctx.moveTo(toX(points[0].distance_miles), toY(points[0].elevation_ft))
    for (let i = 1; i < points.length; i++) ctx.lineTo(toX(points[i].distance_miles), toY(points[i].elevation_ft))
    ctx.lineTo(toX(maxDist), toY(minElev))
    ctx.lineTo(toX(0), toY(minElev))
    ctx.closePath()
    ctx.fillStyle = 'rgba(34, 197, 94, 0.08)'
    ctx.fill()

    // Colored line by surface type
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]
      const b = points[i + 1]
      ctx.beginPath()
      ctx.moveTo(toX(a.distance_miles), toY(a.elevation_ft))
      ctx.lineTo(toX(b.distance_miles), toY(b.elevation_ft))
      ctx.strokeStyle = (a.surface_type ? colors[a.surface_type] : undefined) ?? colors.trail
      ctx.lineWidth = 2
      ctx.lineJoin = 'round'
      ctx.stroke()
    }

    // Y-axis labels
    ctx.fillStyle = '#a8a29e'
    ctx.font = '10px Inter, sans-serif'
    ctx.textAlign = 'right'
    const ySteps = 3
    for (let i = 0; i <= ySteps; i++) {
      const elev = minElev + (i / ySteps) * (maxElev - minElev)
      const y = toY(elev)
      ctx.fillText(`${climbValue(elev, units)}`, PAD.left - 4, y + 3)
      ctx.strokeStyle = 'rgba(168, 162, 158, 0.2)'
      ctx.lineWidth = 0.5
      ctx.beginPath()
      ctx.moveTo(PAD.left, y)
      ctx.lineTo(PAD.left + chartW, y)
      ctx.stroke()
    }

    // X-axis labels
    ctx.textAlign = 'center'
    const xSteps = Math.max(1, Math.min(4, Math.floor(units === 'km' ? maxDist * 1.609 : maxDist)))
    for (let i = 0; i <= xSteps; i++) {
      const dist = (i / xSteps) * maxDist
      ctx.fillText(`${formatNumber(dist, units)}${units}`, toX(dist), HEIGHT - 6)
    }
  }, [profile, colors, dark, width, units])

  const handleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const points = profile?.points
    if (!points || points.length < 2 || width === 0) return
    const chartW = width - PAD.left - PAD.right
    const x = Math.min(PAD.left + chartW, Math.max(PAD.left, event.clientX - event.currentTarget.getBoundingClientRect().left))
    const miles = ((x - PAD.left) / chartW) * points[points.length - 1].distance_miles
    let nearest = 0
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(points[i].distance_miles - miles) < Math.abs(points[nearest].distance_miles - miles)) nearest = i
    }
    const point = points[nearest]
    const before = points[Math.max(0, nearest - 2)]
    const after = points[Math.min(points.length - 1, nearest + 2)]
    const run = (after.distance_miles - before.distance_miles) * 5280
    setCursor({ x, point, grade: run > 0 ? ((after.elevation_ft - before.elevation_ft) / run) * 100 : null })
    setHoverPoint({ lat: point.lat, lng: point.lng })
  }

  const handleLeave = () => {
    setCursor(null)
    setHoverPoint(null)
  }

  return (
    <div
      className={className}
      style={{ position: 'relative', height: HEIGHT, touchAction: 'pan-y' }}
      onPointerMove={handleMove}
      onPointerDown={handleMove}
      onPointerLeave={handleLeave}
    >
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: HEIGHT }}
        role="img"
        aria-label={profile ? `Elevation profile. ${describeProfile(profile, units)}` : 'Elevation profile'}
      />
      {cursor && (
        <>
          <div
            className="pointer-events-none absolute w-px bg-stone-400"
            style={{ left: cursor.x, top: PAD.top, height: HEIGHT - PAD.top - PAD.bottom }}
          />
          <div
            className="pointer-events-none absolute top-0 whitespace-nowrap rounded bg-stone-900 px-1.5 py-0.5 text-[10px] tabular-nums text-white dark:bg-stone-100 dark:text-stone-900"
            style={cursor.x > width / 2 ? { right: width - cursor.x + 6 } : { left: cursor.x + 6 }}
          >
            {formatMarker(cursor.point.distance_miles, units)} · {formatClimb(cursor.point.elevation_ft, units)}
            {cursor.grade != null && ` · ${cursor.grade > 0 ? '+' : ''}${cursor.grade.toFixed(1)}%`}
          </div>
        </>
      )}
    </div>
  )
}

'use client'

import { useEffect, useRef } from 'react'
import type { ElevationProfile } from '@/lib/types'
import { SURFACE_COLORS } from '@/lib/mapbox'

interface Props {
  profile?: ElevationProfile
  className?: string
}

export function ElevationProfile({ profile, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const points = profile?.points
    if (!canvas || !points || points.length < 2) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio ?? 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = rect.width * dpr
    canvas.height = rect.height * dpr
    ctx.scale(dpr, dpr)

    const W = rect.width
    const H = rect.height
    const PAD = { top: 10, right: 12, bottom: 24, left: 36 }
    const chartW = W - PAD.left - PAD.right
    const chartH = H - PAD.top - PAD.bottom

    const elevations = points.map((p) => p.elevation_ft)
    const minElev = Math.min(...elevations) - 20
    const maxElev = Math.max(...elevations) + 20
    const maxDist = points[points.length - 1].distance_miles

    function toX(d: number) {
      return PAD.left + (d / maxDist) * chartW
    }
    function toY(e: number) {
      return PAD.top + chartH - ((e - minElev) / (maxElev - minElev)) * chartH
    }

    // Fill under the line
    ctx.beginPath()
    ctx.moveTo(toX(points[0].distance_miles), toY(points[0].elevation_ft))
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(toX(points[i].distance_miles), toY(points[i].elevation_ft))
    }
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
      ctx.strokeStyle = (a.surface_type ? SURFACE_COLORS[a.surface_type] : undefined) ?? '#22c55e'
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
      ctx.fillText(`${Math.round(elev)}`, PAD.left - 4, y + 3)
      ctx.strokeStyle = 'rgba(168, 162, 158, 0.2)'
      ctx.lineWidth = 0.5
      ctx.beginPath()
      ctx.moveTo(PAD.left, y)
      ctx.lineTo(PAD.left + chartW, y)
      ctx.stroke()
    }

    // X-axis labels
    ctx.textAlign = 'center'
    const xSteps = Math.min(4, Math.floor(maxDist))
    for (let i = 0; i <= xSteps; i++) {
      const dist = (i / xSteps) * maxDist
      ctx.fillText(`${dist.toFixed(1)}mi`, toX(dist), H - 6)
    }
  }, [profile])

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{ width: '100%', height: '120px' }}
      aria-label="Elevation profile chart"
    />
  )
}

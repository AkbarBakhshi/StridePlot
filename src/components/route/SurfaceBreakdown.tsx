'use client'

import { useTheme } from 'next-themes'
import { surfaceColors, SURFACE_LABELS } from '@/lib/mapbox'

interface Props {
  breakdown: Record<string, { miles: number; percent: number }>
  totalDistance: number
  /** Thin bar only, no legend. */
  compact?: boolean
}

export function SurfaceBreakdown({ breakdown, totalDistance, compact = false }: Props) {
  const { resolvedTheme } = useTheme()
  const colors = surfaceColors(resolvedTheme === 'dark')
  const entries = Object.entries(breakdown)
    .filter(([, v]) => v.miles > 0)
    .sort((a, b) => b[1].miles - a[1].miles)

  if (compact) {
    return (
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
        {entries.map(([surface, { miles }]) => (
          <div
            key={surface}
            title={`${SURFACE_LABELS[surface] ?? surface} ${Math.round((miles / totalDistance) * 100)}%`}
            style={{
              width: `${(miles / totalDistance) * 100}%`,
              backgroundColor: colors[surface] ?? '#9ca3af',
            }}
          />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {/* Stacked bar */}
      <div className="flex h-3 w-full overflow-hidden rounded-full">
        {entries.map(([surface, { miles }]) => (
          <div
            key={surface}
            style={{
              width: `${(miles / totalDistance) * 100}%`,
              backgroundColor: colors[surface] ?? '#9ca3af',
            }}
          />
        ))}
      </div>
      {/* Legend */}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {entries.map(([surface, { miles }]) => (
          <div key={surface} className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: colors[surface] ?? '#9ca3af' }}
            />
            <span className="text-xs text-stone-500 dark:text-stone-400">
              {SURFACE_LABELS[surface] ?? surface}{' '}
              <span className="text-stone-400 dark:text-stone-500">
                {Math.round((miles / totalDistance) * 100)}%
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

import { SURFACE_COLORS } from '@/lib/mapbox'
import type { RouteSegment } from '@/lib/types'

interface Props {
  segments: RouteSegment[]
  totalDistance: number
}

const SURFACE_LABELS: Record<string, string> = {
  trail: 'Trail',
  sidewalk: 'Sidewalk',
  residential: 'Residential',
  primary_road: 'Road',
  highway: 'Highway',
}

export function SurfaceBreakdown({ segments, totalDistance }: Props) {
  const grouped = segments.reduce<Record<string, number>>((acc, seg) => {
    acc[seg.surface_type] = (acc[seg.surface_type] ?? 0) + seg.distance_miles
    return acc
  }, {})

  const entries = Object.entries(grouped).sort((a, b) => b[1] - a[1])

  return (
    <div className="space-y-2">
      {/* Stacked bar */}
      <div className="flex h-3 w-full overflow-hidden rounded-full">
        {entries.map(([surface, miles]) => (
          <div
            key={surface}
            style={{
              width: `${(miles / totalDistance) * 100}%`,
              backgroundColor: SURFACE_COLORS[surface] ?? '#9ca3af',
            }}
          />
        ))}
      </div>
      {/* Legend */}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {entries.map(([surface, miles]) => (
          <div key={surface} className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: SURFACE_COLORS[surface] ?? '#9ca3af' }}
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

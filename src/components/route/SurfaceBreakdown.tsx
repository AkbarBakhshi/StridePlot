import { SURFACE_COLORS } from '@/lib/mapbox'

interface Props {
  breakdown: Record<string, { miles: number; percent: number }>
  totalDistance: number
}

const SURFACE_LABELS: Record<string, string> = {
  trail: 'Trail',
  greenway: 'Greenway',
  sidewalk: 'Sidewalk',
  residential: 'Residential',
  residential_quiet: 'Quiet street',
  primary_road: 'Road',
  highway: 'Highway',
}

export function SurfaceBreakdown({ breakdown, totalDistance }: Props) {
  const entries = Object.entries(breakdown)
    .filter(([, v]) => v.miles > 0)
    .sort((a, b) => b[1].miles - a[1].miles)

  return (
    <div className="space-y-2">
      {/* Stacked bar */}
      <div className="flex h-3 w-full overflow-hidden rounded-full">
        {entries.map(([surface, { miles }]) => (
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
        {entries.map(([surface, { miles }]) => (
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

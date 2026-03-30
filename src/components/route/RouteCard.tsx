import { ArrowUp, ArrowDown, Clock, Ruler } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import type { RouteResponse } from '@/lib/types'
import { SurfaceBreakdown } from './SurfaceBreakdown'
import { ElevationProfile } from './ElevationProfile'
import { RouteActions } from './RouteActions'

interface Props {
  route: RouteResponse
  pace?: number
  onRefine?: () => void
}

function formatPace(minutes: number): string {
  const hrs = Math.floor(minutes / 60)
  const mins = minutes % 60
  if (hrs > 0) return `${hrs}h ${mins}m`
  return `${mins}m`
}

export function RouteCard({ route, pace = 9, onRefine }: Props) {
  const estimatedTime = Math.round(route.distance_miles * pace)

  return (
    <Card className="rounded-2xl border-stone-200 bg-white shadow-sm dark:border-stone-700 dark:bg-stone-900">
      <CardHeader className="pb-3 pt-4 px-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-3xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
              {route.distance_miles.toFixed(1)}
              <span className="ml-1 text-base font-normal text-stone-500">mi</span>
            </p>
          </div>
          <div className="flex gap-4 text-right">
            <div>
              <div className="flex items-center justify-end gap-1 text-xs text-stone-500">
                <Clock className="h-3 w-3" />
                Est. time
              </div>
              <p className="text-sm font-semibold text-stone-700 dark:text-stone-300">
                {formatPace(estimatedTime)}
              </p>
            </div>
          </div>
        </div>
        <div className="mt-2 flex gap-4">
          <div className="flex items-center gap-1 text-xs text-stone-500">
            <ArrowUp className="h-3 w-3 text-green-600" />
            <span>{route.elevation_gain_ft} ft gain</span>
          </div>
          <div className="flex items-center gap-1 text-xs text-stone-500">
            <ArrowDown className="h-3 w-3 text-blue-500" />
            <span>{route.elevation_loss_ft} ft loss</span>
          </div>
          <div className="flex items-center gap-1 text-xs text-stone-500">
            <Ruler className="h-3 w-3" />
            <span>{pace}:00/mi pace</span>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 px-4 pb-4">
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-400">
            Surface breakdown
          </p>
          <SurfaceBreakdown segments={route.segments} totalDistance={route.distance_miles} />
        </div>

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-400">
            Elevation profile
          </p>
          <ElevationProfile profile={route.elevation_profile} />
        </div>

        <RouteActions route={route} onRefine={onRefine} />
      </CardContent>
    </Card>
  )
}

import { ArrowUp, ArrowDown, Clock, Ruler, AlertTriangle } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import type { LiveRoute } from '@/lib/types'
import { SurfaceBreakdown } from './SurfaceBreakdown'
import { ElevationProfile } from './ElevationProfile'
import { RouteActions } from './RouteActions'
import { TurnByTurn } from './TurnByTurn'
import { cn } from '@/lib/utils'

interface Props {
  route: LiveRoute
  alternatives?: LiveRoute[]
  selectedRouteId?: string
  onSelectAlternative?: (routeId: string) => void
  pace?: number
  onRefine?: () => void
}

function formatPace(minutes: number): string {
  const hrs = Math.floor(minutes / 60)
  const mins = minutes % 60
  if (hrs > 0) return `${hrs}h ${mins}m`
  return `${mins}m`
}

function getRouteCaveat(route: LiveRoute): string {
  return (
    route.score?.failures?.[0] ??
    route.score?.warnings?.[0] ??
    'Meets the requested loop and distance criteria.'
  )
}

export function RouteCard({
  route,
  alternatives = [route],
  selectedRouteId,
  onSelectAlternative,
  pace = 9,
  onRefine,
}: Props) {
  const estimatedTime = Math.round(route.distance_miles * pace)
  const selectedCaveat = getRouteCaveat(route)
  const selectedHasIssue = Boolean(route.score?.failures?.length || route.score?.warnings?.length)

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
        {alternatives.length > 1 && (
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-400">
                Route options
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                {alternatives.length} choices
              </p>
            </div>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {alternatives.map((option, index) => {
                const isSelected = option.id === (selectedRouteId ?? route.id)
                const hasIssue = Boolean(option.score?.failures?.length || option.score?.warnings?.length)

                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onSelectAlternative?.(option.id)}
                    className={cn(
                      'min-w-[120px] shrink-0 rounded-xl border px-3 py-2 text-left transition-colors',
                      isSelected
                        ? 'border-green-500 bg-green-50 dark:border-green-500 dark:bg-green-950/30'
                        : 'border-stone-200 bg-stone-50 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800/40 dark:hover:bg-stone-800'
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                        Option {index + 1}
                      </p>
                      {hasIssue && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 text-amber-500" />}
                    </div>
                    <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                      {option.distance_miles.toFixed(1)} mi
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {option.estimated_minutes} min
                    </p>
                  </button>
                )
              })}
            </div>
            <div
              className={cn(
                'mt-2 rounded-xl border px-3 py-2 text-xs',
                selectedHasIssue
                  ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-200'
              )}
            >
              {selectedCaveat}
            </div>
          </div>
        )}

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-400">
            Surface breakdown
          </p>
          <SurfaceBreakdown
            breakdown={route.surface_breakdown}
            totalDistance={route.distance_miles}
          />
        </div>

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-400">
            Elevation profile
          </p>
          <ElevationProfile profile={route.elevation_profile} />
        </div>

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-400">
            Directions
          </p>
          <TurnByTurn features={route.geojson.features} />
        </div>

        <RouteActions route={route} onRefine={onRefine} />
      </CardContent>
    </Card>
  )
}

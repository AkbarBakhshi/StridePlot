'use client'

import { useState, type ReactNode } from 'react'
import {
  ArrowUp,
  ArrowDown,
  Clock,
  AlertTriangle,
  ChevronDown,
  GlassWater,
  Loader2,
  TrafficCone,
} from 'lucide-react'
import { Card } from '@/components/ui/card'
import { POI_COLORS } from '@/lib/mapbox'
import { routeNotes } from '@/lib/orchestrator/runner-needs'
import { formatDuration } from '@/lib/pace'
import { useProfileStore } from '@/lib/profile-store'
import { formatClimb, formatDistance, formatNumber } from '@/lib/units'
import { optionTraits } from '@/lib/route-traits'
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
  onRefine?: () => void
  /** True while a follow-up prompt is being parsed or routed; the card collapses to a status line. */
  isUpdating?: boolean
  updatingDetail?: string
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-stone-400">{children}</p>
  )
}

export function RouteCard({
  route,
  alternatives = [route],
  selectedRouteId,
  onSelectAlternative,
  onRefine,
  isUpdating = false,
  updatingDetail,
}: Props) {
  const [expanded, setExpanded] = useState(false)
  const units = useProfileStore((s) => s.units)
  // A follow-up collapses the card and leaves it collapsed so the new chat reply has room.
  if (isUpdating && expanded) setExpanded(false)
  const showDetails = expanded && !isUpdating
  const notes = routeNotes(route.score?.failures ?? [], route.score?.warnings ?? [])
  const selectedHasIssue = notes.length > 0
  const waterCount = route.pois?.filter((poi) => poi.type === 'water').length ?? 0
  const traits = optionTraits(alternatives)

  if (isUpdating) {
    return (
      <Card
        aria-busy
        className="gap-0 rounded-2xl border-stone-200 bg-white py-0 shadow-sm dark:border-stone-700 dark:bg-stone-900"
      >
        <div className="flex items-center gap-3 px-4 py-3">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-green-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-stone-800 dark:text-stone-100">Updating route…</p>
            {updatingDetail && (
              <p className="truncate text-xs text-stone-500 dark:text-stone-400">{updatingDetail}</p>
            )}
          </div>
          <span className="shrink-0 text-sm tabular-nums text-stone-400">
            {formatDistance(route.distance_miles, units)}
          </span>
        </div>
      </Card>
    )
  }

  return (
    <Card className="gap-0 rounded-2xl border-stone-200 bg-white py-0 shadow-sm dark:border-stone-700 dark:bg-stone-900">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={showDetails}
        aria-label={showDetails ? 'Hide route details' : 'Show route details'}
        className="flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-stone-50 dark:hover:bg-stone-800/50"
      >
        <p className="shrink-0 text-2xl font-bold tracking-tight tabular-nums text-stone-900 dark:text-stone-50">
          {formatNumber(route.distance_miles, units)}
          <span className="ml-1 text-sm font-normal text-stone-500">{units}</span>
        </p>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-stone-500 dark:text-stone-400">
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatDuration(route.estimated_minutes)}
            </span>
            <span className="flex items-center gap-1">
              <ArrowUp className="h-3 w-3 text-green-600" aria-hidden />
              <span className="sr-only">Climb </span>
              {formatClimb(route.elevation_gain_ft, units)}
            </span>
            {route.stops && (
              <span
                className="flex items-center gap-1"
                title={`${route.stops.crossings} other road crossings`}
              >
                <TrafficCone className="h-3 w-3" style={{ color: POI_COLORS.traffic_signal }} />
                {route.stops.traffic_signals} {route.stops.traffic_signals === 1 ? 'light' : 'lights'}
              </span>
            )}
            {waterCount > 0 && (
              <span className="flex items-center gap-1">
                <GlassWater className="h-3 w-3" style={{ color: POI_COLORS.water }} />
                {waterCount}
              </span>
            )}
            {selectedHasIssue && (
              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3 w-3" />
                {notes.length === 1 ? 'Note' : `${notes.length} notes`}
              </span>
            )}
          </div>
          <SurfaceBreakdown
            breakdown={route.surface_breakdown}
            totalDistance={route.distance_miles}
            compact
          />
        </div>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-stone-400 transition-transform duration-200',
            showDetails && 'rotate-180'
          )}
        />
      </button>

      {alternatives.length > 1 && (
        <div className="-mt-1 flex gap-1.5 overflow-x-auto px-4 pb-3">
          {alternatives.map((option, index) => {
            const isSelected = option.id === (selectedRouteId ?? route.id)
            const hasIssue = Boolean(option.score?.failures?.length || option.score?.warnings?.length)
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => onSelectAlternative?.(option.id)}
                aria-pressed={isSelected}
                className={cn(
                  'flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs tabular-nums transition-colors',
                  isSelected
                    ? 'border-green-500 bg-green-50 font-medium text-green-800 dark:border-green-500 dark:bg-green-950/40 dark:text-green-200'
                    : 'border-stone-200 text-stone-600 hover:bg-stone-100 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800'
                )}
              >
                {index + 1} · {formatDistance(option.distance_miles, units)}
                {traits[index] && <span className="text-stone-400 dark:text-stone-500">· {traits[index]}</span>}
                {hasIssue && <AlertTriangle className="h-3 w-3 text-amber-500" />}
              </button>
            )
          })}
        </div>
      )}

      {showDetails && (
        <div className="space-y-4 border-t border-stone-100 px-4 py-4 dark:border-stone-800">
          {(alternatives.length > 1 || selectedHasIssue) && (
            <div
              className={cn(
                'rounded-xl border px-3 py-2 text-xs',
                selectedHasIssue
                  ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950/40 dark:text-green-200'
              )}
            >
              {selectedHasIssue ? (
                <ul className="space-y-1">
                  {notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : (
                <p>No issues found with this option.</p>
              )}
            </div>
          )}

          {route.highlights && route.highlights.length > 0 && (
            <ul className="space-y-1 text-xs text-stone-600 dark:text-stone-300">
              {route.highlights.map((highlight) => (
                <li key={highlight} className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-stone-400" />
                  {highlight}
                </li>
              ))}
            </ul>
          )}

          <div>
            <SectionLabel>Surface breakdown</SectionLabel>
            <SurfaceBreakdown breakdown={route.surface_breakdown} totalDistance={route.distance_miles} />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Elevation</p>
              <span className="flex items-center gap-2 text-xs text-stone-500">
                <span className="flex items-center gap-0.5">
                  <ArrowUp className="h-3 w-3 text-green-600" aria-hidden />
                  <span className="sr-only">Climb </span>
                  {formatClimb(route.elevation_gain_ft, units)}
                </span>
                <span className="flex items-center gap-0.5">
                  <ArrowDown className="h-3 w-3 text-blue-500" aria-hidden />
                  <span className="sr-only">Descent </span>
                  {formatClimb(route.elevation_loss_ft, units)}
                </span>
              </span>
            </div>
            <ElevationProfile profile={route.elevation_profile} />
          </div>

          <div>
            <SectionLabel>Directions</SectionLabel>
            <TurnByTurn features={route.geojson.features} />
          </div>

          <RouteActions route={route} onRefine={onRefine} />
        </div>
      )}
    </Card>
  )
}

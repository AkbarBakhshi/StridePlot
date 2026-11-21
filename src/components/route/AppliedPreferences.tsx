'use client'

import { Ban, Droplet, Footprints, Heart, MapPin, MapPinOff, Toilet, X } from 'lucide-react'
import { SURFACE_LABELS } from '@/lib/mapbox'
import { useAppStore } from '@/lib/store'
import { useProfileStore } from '@/lib/profile-store'
import { applyStandingPreferences, NO_STANDING_PREFERENCES } from '@/lib/standing-preferences'
import { formatMarker } from '@/lib/units'

function surfacePlural(surface: string): string {
  if (surface === 'residential') return 'residential streets'
  return `${(SURFACE_LABELS[surface] ?? surface).toLowerCase()}s`
}

/** What's applied to every route beyond the prompt, each removable. */
export function AppliedPreferences() {
  const avoidedSections = useAppStore((s) => s.avoidedSections)
  const removeAvoidedSection = useAppStore((s) => s.removeAvoidedSection)
  const pinnedStart = useAppStore((s) => s.pinnedStart)
  const setPinnedStart = useAppStore((s) => s.setPinnedStart)
  const runs = useProfileStore((s) => s.runHistory.runs)
  const clearRunHistory = useProfileStore((s) => s.clearRunHistory)
  const standing = useProfileStore((s) => s.standingPreferences)
  const forgetPreference = useProfileStore((s) => s.forgetPreference)
  const currentRoute = useAppStore((s) => s.currentRoute)
  const stopEdit = useAppStore((s) => s.stopEdit)
  const removeAddedStop = useAppStore((s) => s.removeAddedStop)
  const units = useProfileStore((s) => s.units)
  const addedStops = currentRoute && stopEdit?.routeId === currentRoute.id ? stopEdit.stops : []

  const remembered = [
    ...standing.avoid_roads.map((road) => ({ item: road, label: `Never ${road}`, icon: <Ban className="h-3 w-3 text-red-600" /> })),
    ...standing.avoid_surfaces.map((surface) => ({
      item: surface,
      label: `No ${surfacePlural(surface)}`,
      icon: <Ban className="h-3 w-3 text-red-600" />,
    })),
    ...standing.preferred_surfaces.map((surface) => ({
      item: surface,
      label: `Prefer ${surfacePlural(surface)}`,
      icon: <Heart className="h-3 w-3 text-green-600" />,
    })),
  ]

  const forget = (item: string) => {
    forgetPreference(item)
    // Follow-ups start from the last parameters, which already include the preference.
    const { lastParsed } = useAppStore.getState()
    if (lastParsed) {
      useAppStore.setState({
        lastParsed: applyStandingPreferences(lastParsed, NO_STANDING_PREFERENCES, [item]),
      })
    }
  }

  if (avoidedSections.length === 0 && runs === 0 && remembered.length === 0 && !pinnedStart && addedStops.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2 text-xs">
      {pinnedStart && (
        <Chip
          icon={<MapPin className="h-3 w-3 text-green-600" />}
          label="Starting from your pin"
          title="Set on the map. Used whenever you don't name a start."
          onRemove={() => setPinnedStart(null)}
        />
      )}
      {remembered.map(({ item, label, icon }) => (
        <Chip
          key={`${label}`}
          icon={icon}
          label={label}
          title="Remembered for every route. Remove it here, or say “116th is fine now”."
          onRemove={() => forget(item)}
        />
      ))}
      {runs > 0 && (
        <Chip
          icon={<Footprints className="h-3 w-3 text-sky-600" />}
          label={`Run history: ${runs} run${runs === 1 ? '' : 's'}`}
          title={`Used to show how much of a route is new to you, and for "somewhere I haven't run".`}
          onRemove={() => {
            if (window.confirm('Forget your imported run history?')) clearRunHistory()
          }}
        />
      )}
      {addedStops.map((stop, index) => {
        const mile = currentRoute?.pois?.find((p) => p.type === stop.type && p.lat === stop.lat && p.lng === stop.lng)?.mile
        const what = stop.type === 'water' ? 'Water' : 'Restroom'
        return (
          <Chip
            key={`${stop.lat},${stop.lng}`}
            icon={
              stop.type === 'water' ? (
                <Droplet className="h-3 w-3 text-sky-600" />
              ) : (
                <Toilet className="h-3 w-3 text-purple-600" />
              )
            }
            label={`${what} added${mile != null ? ` at ${formatMarker(mile, units)}` : ''}`}
            title="Added from the map. Remove it to take the side trip off the route."
            onRemove={() => void removeAddedStop(index)}
          />
        )
      })}
      {avoidedSections.map((section) => (
        <Chip
          key={section.id}
          icon={<MapPinOff className="h-3 w-3 text-red-600" />}
          label={`Avoiding ${section.name}`}
          title="Marked on the map. Applies to new routes until removed."
          onRemove={() => removeAvoidedSection(section.id)}
        />
      ))}
    </div>
  )
}

function Chip({
  icon,
  label,
  title,
  onRemove,
}: {
  icon: React.ReactNode
  label: string
  title: string
  onRemove: () => void
}) {
  return (
    <span
      title={title}
      className="inline-flex max-w-full items-center gap-1 rounded-full border border-stone-200 bg-white py-0.5 pl-2 pr-1 text-stone-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
    >
      {icon}
      <span className="truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove: ${label}`}
        className="rounded-full p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-700 dark:hover:text-stone-100"
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  )
}

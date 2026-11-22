'use client'

import { useEffect, useRef, useState } from 'react'
import { Bookmark, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconTip } from '@/components/ui/icon-tip'
import { useAppStore } from '@/lib/store'
import { useProfileStore } from '@/lib/profile-store'
import { formatDistance } from '@/lib/units'
import { PHONE_MENU } from '@/components/ui/menu-panel'

/** Routes the runner liked, to load again later. */
export function SavedRoutesButton() {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const units = useProfileStore((s) => s.units)
  const savedRoutes = useProfileStore((s) => s.savedRoutes)
  const unsaveRoute = useProfileStore((s) => s.unsaveRoute)
  const loadSharedRoute = useAppStore((s) => s.loadSharedRoute)
  const postNote = useAppStore((s) => s.postNote)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div ref={containerRef}>
      <IconTip label="Saved routes">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label="Saved routes"
          className="h-8 w-8"
        >
          <Bookmark className="h-4 w-4" />
        </Button>
      </IconTip>
      {open && (
        <div className={`absolute right-3 top-14 z-50 w-72 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg dark:border-stone-700 dark:bg-stone-900 ${PHONE_MENU}`}>
          <p className="border-b border-stone-100 px-3 py-2 text-xs font-medium uppercase tracking-wide text-stone-400 dark:border-stone-800">
            Saved routes
          </p>
          {savedRoutes.length === 0 ? (
            <p className="px-3 py-4 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
              Thumbs-up a route and it stays here.
            </p>
          ) : (
          <ul className="max-h-80 overflow-y-auto py-1">
            {savedRoutes.map(({ route, start_name, saved_at }) => (
              <li key={route.id} className="flex items-center hover:bg-stone-50 dark:hover:bg-stone-800">
                <button
                  type="button"
                  onClick={() => {
                    loadSharedRoute(route)
                    postNote(`Loaded your saved ${formatDistance(route.distance_miles, units)} route${start_name ? ` from ${shortName(start_name)}` : ''}.`)
                    setOpen(false)
                  }}
                  className="min-w-0 flex-1 px-3 py-2 text-left"
                >
                  <p className="text-sm font-medium tabular-nums text-stone-800 dark:text-stone-100">
                    {formatDistance(route.distance_miles, units)}
                    <span className="ml-2 text-xs font-normal text-stone-400">
                      {new Date(saved_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    </span>
                  </p>
                  <p className="truncate text-xs text-stone-500 dark:text-stone-400">
                    {start_name ? shortName(start_name) : route.summary}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => unsaveRoute(route.id)}
                  aria-label="Remove saved route"
                  className="mr-2 shrink-0 rounded-full p-1 text-stone-400 hover:bg-stone-200 hover:text-stone-700 dark:hover:bg-stone-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** "Carmel City Center, Veterans Wy, Carmel, Indiana…" → "Carmel City Center" */
function shortName(name: string): string {
  return name.split(',')[0]
}

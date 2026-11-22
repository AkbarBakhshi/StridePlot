'use client'

import { useEffect, useRef, useState } from 'react'
import { Gauge, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconTip } from '@/components/ui/icon-tip'
import { DEFAULT_PACE_MIN_PER_MILE, validPace } from '@/lib/pace'
import { formatPaceIn, paceFromUnit, type DistanceUnit } from '@/lib/units'
import { useAppStore } from '@/lib/store'
import { useProfileStore } from '@/lib/profile-store'
import { describeLimits, PER_CALLER } from '@/lib/rate-limits'
import { PHONE_MENU } from '@/components/ui/menu-panel'

/** "9:30" or "9.5" per mile or km → minutes per mile; null when it isn't a pace. */
function parsePace(text: string, unit: DistanceUnit): number | null {
  const match = text.trim().match(/^(\d{1,2})(?::([0-5]\d))?$/)
  if (match) return validPace(paceFromUnit(Number(match[1]) + Number(match[2] ?? 0) / 60, unit))
  const decimal = Number(text)
  return text.trim() !== '' && Number.isFinite(decimal) ? validPace(paceFromUnit(decimal, unit)) : null
}

/** What one person may do, as enforced by the API (lib/rate-limits.ts). */
const USAGE_LIMITS = [
  { label: 'Messages', limits: PER_CALLER.parse },
  { label: 'Route plans', limits: PER_CALLER.generate },
  { label: 'Stops added on the map', limits: PER_CALLER.addStop },
  { label: 'Share links', limits: PER_CALLER.shareCreate },
]

const UNIT_OPTIONS: Array<{ value: DistanceUnit; label: string }> = [
  { value: 'mi', label: 'Miles · feet' },
  { value: 'km', label: 'Kilometres · metres' },
]

/** The runner's units, pace and home: what the app keeps about them besides preferences and history. */
export function SettingsButton() {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const pace = useProfileStore((s) => s.pace)
  const home = useProfileStore((s) => s.home)
  const setPace = useProfileStore((s) => s.setPace)
  const setHome = useProfileStore((s) => s.setHome)
  const units = useProfileStore((s) => s.units)
  const setUnits = useProfileStore((s) => s.setUnits)
  const lastStart = useAppStore((s) => s.lastRequest)
  const [paceText, setPaceText] = useState('')
  const paceValid = paceText.trim() === '' || parsePace(paceText, units) != null

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const savePace = () => {
    if (paceText.trim() === '') return
    const parsed = parsePace(paceText, units)
    if (parsed) {
      setPace(parsed)
      setPaceText('')
    }
  }

  return (
    <div ref={containerRef}>
      <IconTip label="Settings">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label="Settings"
          className="h-8 w-8"
        >
          <Settings className="h-4 w-4" />
        </Button>
      </IconTip>
      {open && (
        <div className={`absolute right-3 top-14 z-50 w-72 space-y-4 rounded-xl border border-stone-200 bg-white p-3 text-left shadow-lg dark:border-stone-700 dark:bg-stone-900 ${PHONE_MENU}`}>
          <fieldset>
            <legend className="text-xs font-medium uppercase tracking-wide text-stone-400">Units</legend>
            <div className="mt-1.5 flex rounded-lg bg-stone-100 p-0.5 dark:bg-stone-800">
              {UNIT_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className="flex-1 cursor-pointer rounded-md px-2 py-1 text-center text-xs text-stone-600 has-[:checked]:bg-white has-[:checked]:font-medium has-[:checked]:text-stone-900 has-[:checked]:shadow-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-green-500 dark:text-stone-300 dark:has-[:checked]:bg-stone-700 dark:has-[:checked]:text-stone-50"
                >
                  <input
                    type="radio"
                    name="units"
                    value={option.value}
                    checked={units === option.value}
                    onChange={() => setUnits(option.value)}
                    className="sr-only"
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">Applies to new routes and replies.</p>
          </fieldset>

          <div>
            <label htmlFor="pace" className="text-xs font-medium uppercase tracking-wide text-stone-400">
              Pace
            </label>
            <p className="mb-1.5 mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              {pace
                ? `${formatPaceIn(pace, units)}. Used for run times and for "45 minute run".`
                : `Not set — using an easy ${formatPaceIn(DEFAULT_PACE_MIN_PER_MILE, units)}. You can also just say "I run 9:30 miles".`}
            </p>
            <div className="flex gap-2">
              <input
                id="pace"
                value={paceText}
                onChange={(e) => setPaceText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && savePace()}
                placeholder={units === 'km' ? 'min per km, e.g. 5:45' : 'min per mile, e.g. 9:30'}
                aria-invalid={!paceValid}
                className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-transparent px-2 py-1 text-sm outline-none focus:border-green-500 aria-invalid:border-red-400 dark:border-stone-700"
              />
              <Button size="sm" variant="outline" onClick={savePace} disabled={paceText.trim() === '' || !paceValid}>
                Save
              </Button>
              {pace && (
                <Button size="sm" variant="ghost" onClick={() => setPace(null)}>
                  Clear
                </Button>
              )}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Home</p>
            <p className="mb-1.5 mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              {home
                ? `${home.name}. "From home" starts here.`
                : 'Not set — "from home" starts from where you are. Plan a route from your address, then save its start here.'}
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!lastStart}
                onClick={() =>
                  lastStart &&
                  setHome({
                    lat: lastStart.start.lat,
                    lng: lastStart.start.lng,
                    name: (lastStart.start_name ?? 'Saved start').split(',')[0],
                  })
                }
                title={lastStart ? undefined : 'Plan a route first'}
              >
                Use this route&apos;s start
              </Button>
              {home && (
                <Button size="sm" variant="ghost" onClick={() => setHome(null)}>
                  Clear
                </Button>
              )}
            </div>
          </div>

          <section aria-labelledby="usage-limits" className="border-t border-stone-200 pt-3 dark:border-stone-700">
            <p
              id="usage-limits"
              className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-stone-400"
            >
              <Gauge className="h-3.5 w-3.5" aria-hidden />
              Usage limits
            </p>
            <p className="mb-1.5 mt-0.5 text-xs text-stone-500 dark:text-stone-400">
              StridePlot is free, so each person has a fair share:
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              {USAGE_LIMITS.map(({ label, limits }) => (
                <div key={label} className="contents">
                  <dt className="text-stone-600 dark:text-stone-300">{label}</dt>
                  <dd className="whitespace-nowrap text-right tabular-nums text-stone-500 dark:text-stone-400">{describeLimits(limits)}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-1.5 text-xs text-stone-500 dark:text-stone-400">
              There&apos;s also a daily total for everyone. If you reach a limit, I&apos;ll say when you can try again.
            </p>
          </section>
        </div>
      )}
    </div>
  )
}

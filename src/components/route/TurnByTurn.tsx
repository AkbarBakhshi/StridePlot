'use client'

import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useProfileStore } from '@/lib/profile-store'
import { formatNumber } from '@/lib/units'

interface Props {
  features: GeoJSON.Feature[]
}

// Generic unnamed path labels Valhalla uses when there's no OSM name
const GENERIC_DESTINATIONS = [
  'the walkway',
  'the crosswalk',
  'the path',
  'the steps',
  'the ramp',
  'the sidewalk',
  'the footway',
  'the track',
]

// Instruction patterns worth showing (named road or meaningful navigational choice)
const USEFUL_PATTERNS = [
  /\bhead\b/i,       // "Head north on Oak St"
  /\bdepart\b/i,     // starting maneuver
  /\barrive\b/i,     // destination
  /\bturn\b/i,       // but filtered below if destination is generic
  /\bbear\b/i,
  /\bkeep\b.*\bfork\b/i,
  /\bfork\b/i,
  /\bu-turn\b/i,
  /\bmerge\b/i,
  /\btake\b/i,
]

function isUseful(text: string): boolean {
  const lower = text.toLowerCase()
  // Skip turns whose destination is a generic unnamed path
  if (GENERIC_DESTINATIONS.some((dest) => lower.endsWith(dest) || lower.includes(dest + '.'))) {
    return false
  }
  // Must match at least one useful pattern
  return USEFUL_PATTERNS.some((re) => re.test(text))
}

export function TurnByTurn({ features }: Props) {
  const [expanded, setExpanded] = useState(false)

  // Each instruction with the mile it happens at.
  const raw: Array<{ text: string; mile: number }> = []
  let mile = 0
  for (const feature of features) {
    const inst = feature.properties?.instruction
    const text = inst == null ? '' : typeof inst === 'string' ? inst : String(inst)
    if (text.trim().length > 0) raw.push({ text, mile })
    mile += Number(feature.properties?.distance ?? 0)
  }

  // Always include first and last; filter middle for useful steps; deduplicate adjacent
  const steps: Array<{ text: string; mile: number }> = []
  for (let i = 0; i < raw.length; i++) {
    const step = raw[i]
    const isFirst = i === 0
    const isLast = i === raw.length - 1
    if ((isFirst || isLast || isUseful(step.text)) && step.text !== steps[steps.length - 1]?.text) {
      steps.push(step)
    }
  }

  if (steps.length === 0) return null

  const PREVIEW = 4
  const preview = steps.slice(0, PREVIEW)
  const rest = steps.slice(PREVIEW)

  return (
    <div className="space-y-1.5">
      {preview.map((step, i) => (
        <Step key={i} index={i + 1} text={step.text} mile={step.mile} />
      ))}
      {rest.length > 0 && (
        <>
          {expanded &&
            rest.map((step, i) => <Step key={i + PREVIEW} index={i + PREVIEW + 1} text={step.text} mile={step.mile} />)}
          <button
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1 text-xs text-stone-400 hover:text-stone-600 dark:hover:text-stone-300 transition-colors"
          >
            {expanded ? (
              <>
                <ChevronUp className="h-3 w-3" />
                Show less
              </>
            ) : (
              <>
                <ChevronDown className="h-3 w-3" />
                +{rest.length} more steps
              </>
            )}
          </button>
        </>
      )}
    </div>
  )
}

function Step({ index, text, mile }: { index: number; text: string; mile: number }) {
  const units = useProfileStore((s) => s.units)
  return (
    <div className="flex gap-2 text-xs">
      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-stone-200 text-[10px] font-semibold text-stone-600 dark:bg-stone-700 dark:text-stone-300">
        {index}
      </span>
      <span className="w-10 shrink-0 tabular-nums text-stone-400 leading-relaxed">
        {units} {formatNumber(mile, units)}
      </span>
      <span className="text-stone-600 dark:text-stone-400 leading-relaxed">{text}</span>
    </div>
  )
}

'use client'

import { Check, Loader2, MapPin, Route, Sparkles } from 'lucide-react'
import { useAppStore } from '@/lib/store'
import type { LoadingPipelineStep } from '@/lib/store'
import { cn } from '@/lib/utils'

const STEPS: {
  id: LoadingPipelineStep
  title: string
  Icon: typeof Sparkles
}[] = [
  { id: 'parse', title: 'Understand your request', Icon: Sparkles },
  { id: 'start', title: 'Pin your start', Icon: MapPin },
  { id: 'route', title: 'Build your route', Icon: Route },
]

function stepIndex(step: LoadingPipelineStep | null): number {
  if (step == null) return 0
  const i = STEPS.findIndex((s) => s.id === step)
  return i >= 0 ? i : 0
}

export function RoutePipelineLoader() {
  const loadingPhase = useAppStore((s) => s.loadingPhase)
  const loadingPipelineStep = useAppStore((s) => s.loadingPipelineStep)
  const loadingPipelineDetail = useAppStore((s) => s.loadingPipelineDetail)

  /** While parsing we may not know yet if this is a route — show only step 1. */
  const showFullPipeline = loadingPhase !== 'parsing'
  const visibleSteps = showFullPipeline ? STEPS : STEPS.slice(0, 1)
  const activeIdx = stepIndex(loadingPipelineStep)

  return (
    <div
      className="w-full min-w-56 text-left"
      role="status"
      aria-live="polite"
      aria-label="Route generation progress"
    >
      <div className="space-y-0">
        {visibleSteps.map((step, i) => {
          const globalIdx = STEPS.findIndex((s) => s.id === step.id)
          const isComplete = globalIdx < activeIdx
          const isActive = globalIdx === activeIdx
          const isPending = globalIdx > activeIdx
          const Icon = step.Icon

          return (
            <div key={step.id} className="flex gap-3">
              <div className="flex flex-col items-center">
                <div
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                    isComplete &&
                      'border-green-600 bg-green-600 text-white dark:border-green-500 dark:bg-green-500',
                    isActive &&
                      'border-green-600 bg-white text-green-600 dark:border-green-500 dark:bg-stone-800 dark:text-green-400',
                    isPending && 'border-stone-200 bg-stone-50 text-stone-300 dark:border-stone-600 dark:bg-stone-900/50 dark:text-stone-600'
                  )}
                >
                  {isComplete ? (
                    <Check className="h-4 w-4" strokeWidth={2.5} />
                  ) : isActive ? (
                    <Loader2 className="h-4 w-4 animate-[spin_0.5s_linear_infinite]" />
                  ) : (
                    <Icon className="h-4 w-4" />
                  )}
                </div>
                {i < visibleSteps.length - 1 && (
                  <div
                    className={cn(
                      'my-1 min-h-3 w-0.5 flex-1 rounded-full',
                      isComplete ? 'bg-green-600 dark:bg-green-500' : 'bg-stone-200 dark:bg-stone-600'
                    )}
                    aria-hidden
                  />
                )}
              </div>
              <div className={cn('min-w-0 pb-4', i === visibleSteps.length - 1 && 'pb-0')}>
                <p
                  className={cn(
                    'text-sm font-medium leading-tight',
                    isActive && 'text-stone-900 dark:text-stone-50',
                    isComplete && 'text-stone-600 dark:text-stone-400',
                    isPending && 'text-stone-400 dark:text-stone-500'
                  )}
                >
                  {step.title}
                </p>
                {isActive && loadingPipelineDetail ? (
                  <p className="mt-1 text-xs leading-snug text-stone-500 dark:text-stone-400">
                    {loadingPipelineDetail}
                  </p>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

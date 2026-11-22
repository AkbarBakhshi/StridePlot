'use client'

import { Dialog } from '@base-ui/react/dialog'
import { MessageSquareHeart, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { reverseGeocodeArea } from '@/lib/api'
import { deviceFromBrowser, FEEDBACK_FORM_URL, feedbackFormUrl } from '@/lib/feedback'
import { useAppStore } from '@/lib/store'
import { cn } from '@/lib/utils'

/** How long the pop-up waits for the town name before opening the form without it. */
const AREA_LOOKUP_MS = 1500

/**
 * The form, filled in with the device, the runner's latest request and the town the run is in
 * (the route's start, else the dropped pin, else the middle of the map). Built once when the
 * pop-up opens, so the frame doesn't reload while they type.
 */
function FeedbackForm() {
  const [src, setSrc] = useState<string | null>(null)

  useEffect(() => {
    const { messages, lastRequest, pinnedStart, mapCenter } = useAppStore.getState()
    const request = messages.findLast((m) => m.role === 'user')?.content
    // A start from a dropped pin has a description ("the pin you dropped"), not a place name.
    const startName = lastRequest?.start_name?.startsWith('the ') ? null : lastRequest?.start_name
    const point = lastRequest?.start ?? pinnedStart ?? mapCenter
    const device = deviceFromBrowser(navigator.userAgent, navigator.maxTouchPoints)

    const lookup = new AbortController()
    const timer = setTimeout(() => lookup.abort(), AREA_LOOKUP_MS)
    let open = true
    const area = point ? reverseGeocodeArea(point.lat, point.lng, lookup.signal) : Promise.resolve(null)
    area.then((town) => {
      clearTimeout(timer)
      if (open) setSrc(feedbackFormUrl({ device, request, area: town ?? startName }))
    })
    return () => {
      open = false
      clearTimeout(timer)
      lookup.abort()
    }
  }, [])

  if (!src) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-stone-500 dark:text-stone-400">
        Loading the form…
      </div>
    )
  }
  return (
    <iframe src={src} title="Feedback form" className="min-h-0 w-full flex-1 bg-white">
      Loading…
    </iframe>
  )
}

/**
 * A "Feedback" button that floats over the map in every layout, and opens the feedback form
 * (a Google Form, `lib/feedback.ts`) in a pop-up.
 */
export function FeedbackButton({ className }: { className?: string }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        className={cn(
          'flex h-8 items-center gap-1.5 rounded-full bg-green-600 px-3 text-xs font-semibold text-white shadow-md ring-1 ring-white/30 hover:bg-green-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-300',
          className
        )}
      >
        <MessageSquareHeart className="h-4 w-4" aria-hidden />
        Feedback
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 flex h-[min(85dvh,48rem)] w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl outline-none dark:border-stone-700 dark:bg-stone-900">
          <div className="flex items-start gap-3 border-b border-stone-200 px-5 py-4 dark:border-stone-800">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-base font-semibold text-stone-900 dark:text-stone-50">
                Send feedback
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-sm text-stone-500 dark:text-stone-400">
                What worked, what didn&apos;t, and what you&apos;d like StridePlot to do next.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close"
              className="rounded-md p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-50"
            >
              <X className="h-5 w-5" />
            </Dialog.Close>
          </div>
          {FEEDBACK_FORM_URL ? (
            <FeedbackForm />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <MessageSquareHeart className="h-10 w-10 text-green-600" aria-hidden />
              <p className="font-medium text-stone-800 dark:text-stone-100">The feedback form is coming soon.</p>
              <p className="max-w-sm text-sm text-stone-500 dark:text-stone-400">
                Thanks for trying StridePlot. Check back shortly to tell us how it went.
              </p>
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

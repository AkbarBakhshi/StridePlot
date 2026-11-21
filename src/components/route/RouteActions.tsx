'use client'

import { useState, type Dispatch, type SetStateAction } from 'react'
import { Check, Download, Footprints, Share2, Pencil, ThumbsDown, ThumbsUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { LiveRoute } from '@/lib/types'
import { downloadGPX, generateGPX } from '@/lib/gpx'
import { createSharedRoute } from '@/lib/api'
import { useAppStore } from '@/lib/store'
import { useProfileStore } from '@/lib/profile-store'
import { formatDistance } from '@/lib/units'

interface Props {
  route: LiveRoute
  onRefine?: () => void
}

export function RouteActions({ route, onRefine }: Props) {
  const prefillPrompt = useAppStore((s) => s.prefillPrompt)
  const markRouteAsRun = useProfileStore((s) => s.markRouteAsRun)
  const units = useProfileStore((s) => s.units)
  const alreadyRan = useProfileStore((s) => s.ranRouteIds.includes(route.id))
  const saved = useProfileStore((s) => s.savedRoutes.some((entry) => entry.route.id === route.id))
  const saveRoute = useProfileStore((s) => s.saveRoute)
  const unsaveRoute = useProfileStore((s) => s.unsaveRoute)
  const startName = useAppStore((s) => s.lastRequest?.start_name ?? null)
  const [shareLabel, setShareLabel] = useState('Share')
  const [gpxLabel, setGpxLabel] = useState('GPX')
  const [refineLabel, setRefineLabel] = useState('Tidy up')

  const setTemporaryLabel = (
    setter: Dispatch<SetStateAction<string>>,
    value: string,
    reset: string
  ) => {
    setter(value)
    window.setTimeout(() => setter(reset), 1800)
  }

  const caveat =
    route.score?.failures?.[0] ??
    route.score?.warnings?.[0] ??
    null

  const handleDownload = () => {
    downloadGPX(route)
    setTemporaryLabel(setGpxLabel, 'Saved', 'GPX')
  }

  const handleShare = async () => {
    const date = new Date().toISOString().split('T')[0]
    const filename = `strideplot-${route.distance_miles}mi-${date}.gpx`
    let shareUrl: string

    try {
      // The request behind the route travels with it, so whoever opens the link can refine it.
      const { lastParsed, lastRequest, routeAlternatives } = useAppStore.getState()
      const fromThisRequest = routeAlternatives.some((option) => option.id === route.id)
      shareUrl = (
        await createSharedRoute(
          route,
          fromThisRequest && lastParsed && lastRequest ? { parsed: lastParsed, request: lastRequest } : undefined
        )
      ).url
    } catch {
      setTemporaryLabel(setShareLabel, 'Failed', 'Share')
      return
    }

    const shareText = [
      `StridePlot: ${formatDistance(route.distance_miles, units)} • ${route.estimated_minutes} min`,
      route.summary,
      caveat ? `Caveat: ${caveat}` : null,
      `Open this exact route: ${shareUrl}`,
    ]
      .filter(Boolean)
      .join('\n')
    const clipboardText = shareUrl
    const gpxFile =
      typeof File !== 'undefined'
        ? new File([generateGPX(route)], filename, {
            type: 'application/gpx+xml',
          })
        : null

    try {
      if (
        navigator.share &&
        gpxFile &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [gpxFile] })
      ) {
        await navigator.share({
          title: `${formatDistance(route.distance_miles, units)} StridePlot`,
          text: shareText,
          files: [gpxFile],
        })
        setTemporaryLabel(setShareLabel, 'Shared', 'Share')
        return
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
    }

    try {
      if (navigator.share) {
        await navigator.share({
          title: `${formatDistance(route.distance_miles, units)} StridePlot`,
          text: shareText,
          url: shareUrl,
        })
        setTemporaryLabel(setShareLabel, 'Shared', 'Share')
        return
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clipboardText)
        setTemporaryLabel(setShareLabel, 'Copied', 'Share')
        return
      }
    } catch {
      // Fall through to legacy copy
    }

    if (legacyCopyText(clipboardText)) {
      setTemporaryLabel(setShareLabel, 'Copied', 'Share')
      return
    }

    setTemporaryLabel(setShareLabel, 'Failed', 'Share')
  }

  const handleRefine = () => {
    const prompt = `Refine this route. Keep the same start location and keep it around ${route.distance_miles.toFixed(
      1
    )} miles, but make it cleaner with less overlap/backtracking and avoid driveway or dead-end spur detours.`
    prefillPrompt(prompt)
    onRefine?.()
    setTemporaryLabel(setRefineLabel, 'Ready', 'Tidy up')
  }

  const handleDislike = () => {
    prefillPrompt('Not this one — ')
    onRefine?.()
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-stone-500 dark:text-stone-400">
          {saved ? 'Saved to your routes' : 'How does this route look?'}
        </span>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => (saved ? unsaveRoute(route.id) : saveRoute(route, startName))}
            aria-pressed={saved}
            aria-label={saved ? 'Remove from saved routes' : 'Like and save this route'}
            title={saved ? 'Remove from saved routes' : 'Save to your routes'}
            className="h-7 w-7"
          >
            <ThumbsUp className={cn('h-3.5 w-3.5', saved && 'fill-green-600 text-green-600')} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleDislike}
            aria-label="Dislike this route and say why"
            title="Tell me what's wrong and I'll try another"
            className="h-7 w-7"
          >
            <ThumbsDown className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={handleDownload}
          className="flex-1 gap-1.5 text-xs"
          aria-label="Download GPX file"
        >
          <Download className="h-3.5 w-3.5" />
          {gpxLabel}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={handleShare}
          className="flex-1 gap-1.5 text-xs"
          aria-label="Share route"
        >
          <Share2 className="h-3.5 w-3.5" />
          {shareLabel}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={handleRefine}
          className="flex-1 gap-1.5 text-xs"
          aria-label="Ask for a cleaner version of this route"
          title="Fills in a request for the same run with less overlap and fewer spurs — edit it before sending"
        >
          <Pencil className="h-3.5 w-3.5" />
          {refineLabel}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => markRouteAsRun(route)}
          disabled={alreadyRan}
          className="flex-1 gap-1.5 text-xs"
          aria-label="Add this route to your run history"
          title="Add to your run history, so 'somewhere new' steers away from it"
        >
          {alreadyRan ? <Check className="h-3.5 w-3.5" /> : <Footprints className="h-3.5 w-3.5" />}
          {alreadyRan ? 'Logged' : 'Ran it'}
        </Button>
      </div>
    </div>
  )
}

function legacyCopyText(text: string): boolean {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()

  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}

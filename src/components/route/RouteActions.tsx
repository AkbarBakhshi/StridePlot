'use client'

import { useState, type Dispatch, type SetStateAction } from 'react'
import { Download, Share2, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { LiveRoute } from '@/lib/types'
import { downloadGPX, generateGPX } from '@/lib/gpx'
import { createSharedRoute } from '@/lib/api'
import { useAppStore } from '@/lib/store'

interface Props {
  route: LiveRoute
  onRefine?: () => void
}

export function RouteActions({ route, onRefine }: Props) {
  const prefillPrompt = useAppStore((s) => s.prefillPrompt)
  const [shareLabel, setShareLabel] = useState('Share')
  const [gpxLabel, setGpxLabel] = useState('GPX')
  const [refineLabel, setRefineLabel] = useState('Edit')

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
    const filename = `routaly-${route.distance_miles}mi-${date}.gpx`
    let shareUrl: string

    try {
      shareUrl = (await createSharedRoute(route)).url
    } catch {
      setTemporaryLabel(setShareLabel, 'Failed', 'Share')
      return
    }

    const shareText = [
      `Routaly: ${route.distance_miles.toFixed(1)} miles • ${route.estimated_minutes} min`,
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
          title: `${route.distance_miles.toFixed(1)} mi Routaly`,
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
          title: `${route.distance_miles.toFixed(1)} mi Routaly`,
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
    setTemporaryLabel(setRefineLabel, 'Ready', 'Edit')
  }

  return (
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
        aria-label="Refine route"
      >
        <Pencil className="h-3.5 w-3.5" />
        {refineLabel}
      </Button>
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

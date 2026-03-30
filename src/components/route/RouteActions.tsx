'use client'

import { Download, Share2, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { RouteResponse } from '@/lib/types'
import { downloadGPX } from '@/lib/gpx'

interface Props {
  route: RouteResponse
  onRefine?: () => void
}

export function RouteActions({ route, onRefine }: Props) {
  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
    } catch {
      // clipboard not available
    }
  }

  return (
    <div className="flex gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={() => downloadGPX(route)}
        className="flex-1 gap-1.5 text-xs"
        aria-label="Download GPX file"
      >
        <Download className="h-3.5 w-3.5" />
        GPX
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={handleShare}
        className="flex-1 gap-1.5 text-xs"
        aria-label="Share route"
      >
        <Share2 className="h-3.5 w-3.5" />
        Share
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={onRefine}
        className="flex-1 gap-1.5 text-xs"
        aria-label="Refine route"
      >
        <Pencil className="h-3.5 w-3.5" />
        Refine
      </Button>
    </div>
  )
}

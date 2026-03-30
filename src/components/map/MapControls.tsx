'use client'

import { Satellite, Map, Navigation } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { MapStyle } from '@/lib/mapbox'
import { cn } from '@/lib/utils'

interface Props {
  currentStyle: MapStyle
  onStyleChange: (style: MapStyle) => void
  onRecenter?: () => void
  hasRoute: boolean
}

export function MapControls({ currentStyle, onStyleChange, onRecenter, hasRoute }: Props) {
  const isOutdoors = currentStyle === 'outdoors'

  return (
    <div className="absolute right-12 top-3 z-10 flex flex-col gap-1.5">
      <Button
        variant="outline"
        size="icon"
        onClick={() => onStyleChange(isOutdoors ? 'satellite' : 'outdoors')}
        aria-label={isOutdoors ? 'Switch to satellite view' : 'Switch to outdoors view'}
        className="h-8 w-8 rounded-lg bg-white/90 backdrop-blur-sm shadow-sm dark:bg-stone-900/90"
      >
        {isOutdoors ? (
          <Satellite className="h-3.5 w-3.5" />
        ) : (
          <Map className="h-3.5 w-3.5" />
        )}
      </Button>

      {hasRoute && onRecenter && (
        <Button
          variant="outline"
          size="icon"
          onClick={onRecenter}
          aria-label="Re-center on route"
          className={cn(
            'h-8 w-8 rounded-lg bg-white/90 backdrop-blur-sm shadow-sm dark:bg-stone-900/90'
          )}
        >
          <Navigation className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  )
}

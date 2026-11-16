'use client'

import { Navigation } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface Props {
  onRecenter?: () => void
  hasRoute: boolean
}

export function MapControls({ onRecenter, hasRoute }: Props) {
  if (!hasRoute || !onRecenter) return null

  return (
    <div className="absolute right-12 top-3 z-10">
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
    </div>
  )
}

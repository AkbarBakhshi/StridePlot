'use client'

import { useEffect, useRef, useState } from 'react'
import { Footprints, Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconTip } from '@/components/ui/icon-tip'
import { useAppStore } from '@/lib/store'
import { useProfileStore } from '@/lib/profile-store'
import { PHONE_MENU } from '@/components/ui/menu-panel'

/** Past runs imported from GPX, used so routes can prefer somewhere new. */
export function RunHistoryButton() {
  const inputRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const importGpxFiles = useProfileStore((s) => s.importGpxFiles)
  const runs = useProfileStore((s) => s.runHistory.runs)
  const postNote = useAppStore((s) => s.postNote)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setImporting(true)
    try {
      const { imported, skipped } = await importGpxFiles([...files])
      const skippedNote = skipped > 0 ? ` ${skipped} file${skipped === 1 ? ' had' : 's had'} no GPS track and ${skipped === 1 ? 'was' : 'were'} skipped.` : ''
      postNote(
        imported > 0
          ? `Imported ${imported} run${imported === 1 ? '' : 's'}.${skippedNote} Routes now show how much is new to you — ask for "somewhere I haven't run" to steer away from familiar paths.`
          : `I couldn't find a GPS track in ${files.length === 1 ? 'that file' : 'those files'}. Export runs as GPX (in Strava: activity → ⋯ → Export GPX).`
      )
      if (imported > 0) setOpen(false)
    } finally {
      setImporting(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div ref={containerRef}>
      <input
        ref={inputRef}
        type="file"
        accept=".gpx,application/gpx+xml"
        multiple
        className="hidden"
        onChange={(e) => void handleFiles(e.target.files)}
      />
      <IconTip label="Your runs">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label={runs > 0 ? `Your runs, ${runs} imported` : 'Your runs'}
          className="h-8 w-8"
        >
          <Footprints className="h-4 w-4" />
        </Button>
      </IconTip>
      {open && (
        <div className={`absolute right-3 top-14 z-50 w-72 rounded-xl border border-stone-200 bg-white p-3 shadow-lg dark:border-stone-700 dark:bg-stone-900 ${PHONE_MENU}`}>
          <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Your runs</p>
          <p className="mb-3 mt-1 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
            {runs > 0
              ? `${runs} run${runs === 1 ? '' : 's'} imported. Routes can show how much is new to you, and “somewhere I haven’t run” stays off familiar paths.`
              : 'None yet. Import GPX from Strava or Garmin so routes can prefer somewhere you haven’t run.'}
          </p>
          <Button size="sm" variant="outline" onClick={() => inputRef.current?.click()} disabled={importing}>
            {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            Import GPX
          </Button>
        </div>
      )}
    </div>
  )
}

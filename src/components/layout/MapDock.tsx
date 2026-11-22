'use client'

import { MessagesSquare, PanelLeftOpen } from 'lucide-react'
import { IconTip } from '@/components/ui/icon-tip'
import { Logo } from '@/components/shared/Logo'
import { HeaderActions } from '@/components/layout/HeaderActions'
import { AppliedPreferences } from '@/components/route/AppliedPreferences'
import { PromptInput } from '@/components/chat/PromptInput'
import { useAppStore } from '@/lib/store'

/** Width of the dock, so the map can frame routes beside it. */
export const MAP_DOCK_WIDTH = 400
/** Gap between the dock and the edges of the map. */
export const MAP_DOCK_MARGIN = 12

/**
 * Map focus on desktop: the chat steps aside and the map fills the window. This floating
 * dock keeps what a runner needs next to the route — the latest reply (click it for the
 * whole conversation), the route card, and the prompt for a change.
 */
export function MapDock({ routeCard, onOpenChat }: { routeCard: React.ReactNode; onOpenChat: () => void }) {
  // Before any route, the dock is the prompt (and the latest reply, if there is one).
  const latest = useAppStore((s) => [...s.messages].reverse().find((m) => m.role === 'assistant' && !m.isTyping))
  const working = useAppStore((s) => s.loadingPhase === 'parsing' || s.loadingPhase === 'generating')
  const detail = useAppStore((s) => s.loadingPipelineDetail)
  const reply = working ? detail || 'Working on it…' : latest ? String(latest.content) : ''

  return (
    <div
      className="pointer-events-none absolute z-20 flex flex-col"
      style={{ left: MAP_DOCK_MARGIN, top: MAP_DOCK_MARGIN, bottom: MAP_DOCK_MARGIN, width: MAP_DOCK_WIDTH }}
    >
      {/* Not overflow-hidden: the header's menus (settings, history…) open past the dock's edge. */}
      <section
        aria-label="Route and chat"
        className="pointer-events-auto flex max-h-full flex-col rounded-2xl border border-stone-200 bg-white/95 shadow-xl backdrop-blur-md animate-in fade-in slide-in-from-left-4 duration-300 dark:border-stone-700 dark:bg-stone-900/95"
      >
        <div className="flex min-w-0 items-center gap-1.5 border-b border-stone-200 px-3 py-2.5 dark:border-stone-800">
          <IconTip label="Expand chat (⌘B)">
            <button
              type="button"
              onClick={onOpenChat}
              aria-label="Expand chat"
              aria-keyshortcuts="Meta+B Control+B"
              className="flex h-8 w-8 items-center justify-center rounded-md text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-stone-50"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </IconTip>
          <div className="min-w-0 flex-1">
            <Logo compact />
          </div>
          <HeaderActions />
        </div>

        {reply && (
          <button
            type="button"
            onClick={onOpenChat}
            className="group flex w-full items-start gap-2 border-b border-stone-200 px-4 py-3 text-left hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/60"
          >
            <p
              className="min-w-0 flex-1 text-sm leading-snug text-stone-700 line-clamp-3 dark:text-stone-200"
              aria-live={working ? 'polite' : undefined}
            >
              {reply}
            </p>
            <span className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-green-700 group-hover:bg-green-50 dark:text-green-400 dark:group-hover:bg-green-950">
              <MessagesSquare className="h-3.5 w-3.5" aria-hidden />
              Open chat
            </span>
          </button>
        )}

        {routeCard && <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">{routeCard}</div>}

        <div className="border-t border-stone-200 dark:border-stone-800">
          <AppliedPreferences />
          <PromptInput />
        </div>
      </section>
    </div>
  )
}

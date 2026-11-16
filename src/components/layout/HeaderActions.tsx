'use client'

import { Moon, SquarePen, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { ChatHistoryButton } from '@/components/chat/ChatHistoryButton'
import { RunHistoryButton } from '@/components/route/RunHistoryButton'
import { SavedRoutesButton } from '@/components/route/SavedRoutesButton'
import { SettingsButton } from '@/components/route/SettingsButton'
import { Button } from '@/components/ui/button'
import { IconTip } from '@/components/ui/icon-tip'
import { useAppStore } from '@/lib/store'

/** Conversation controls, then the runner's library, then app settings. */
export function HeaderActions() {
  const resetConversation = useAppStore((s) => s.resetConversation)
  const { resolvedTheme, setTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'

  return (
    <div className="flex shrink-0 items-center">
      <div className="flex items-center rounded-lg bg-stone-200/70 p-0.5 dark:bg-stone-800" role="group" aria-label="Conversations">
        <IconTip label="New conversation">
          <Button
            size="icon"
            onClick={resetConversation}
            aria-label="New conversation"
            className="h-8 w-8 bg-green-600 text-white hover:bg-green-700"
          >
            <SquarePen className="h-4 w-4" />
          </Button>
        </IconTip>
        <ChatHistoryButton />
      </div>
      <span className="mx-1.5 h-4 w-px bg-stone-300 dark:bg-stone-600" aria-hidden />
      <SavedRoutesButton />
      <RunHistoryButton />
      <span className="mx-1.5 h-4 w-px bg-stone-300 dark:bg-stone-600" aria-hidden />
      <SettingsButton />
      <IconTip label={isDark ? 'Light mode' : 'Dark mode'}>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setTheme(isDark ? 'light' : 'dark')}
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          className="h-8 w-8"
        >
          {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
      </IconTip>
    </div>
  )
}

'use client'

import { useEffect, useRef, useState } from 'react'
import { MessagesSquare, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconTip } from '@/components/ui/icon-tip'
import { formatConversationWhen } from '@/lib/chat-history'
import { useChatHistoryStore } from '@/lib/chat-history-store'
import { useAppStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { formatDistance } from '@/lib/units'
import { useProfileStore } from '@/lib/profile-store'
import { PHONE_MENU } from '@/components/ui/menu-panel'

/** Past conversations kept in localStorage. Opening one puts it back on the map. */
export function ChatHistoryButton() {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const conversations = useChatHistoryStore((s) => s.conversations)
  const units = useProfileStore((s) => s.units)
  const currentId = useAppStore((s) => s.conversationId)
  const openConversation = useAppStore((s) => s.openConversation)
  const deleteConversation = useAppStore((s) => s.deleteConversation)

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

  return (
    <div ref={containerRef}>
      <IconTip label="Chat history">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label={conversations.length > 0 ? `Chat history, ${conversations.length} saved` : 'Chat history'}
          className="h-8 w-8"
        >
          <MessagesSquare className="h-4 w-4" />
        </Button>
      </IconTip>
      {open && (
        <div className={`absolute right-3 top-14 z-50 w-72 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg dark:border-stone-700 dark:bg-stone-900 ${PHONE_MENU}`}>
          <p className="border-b border-stone-100 px-3 py-2 text-xs font-medium uppercase tracking-wide text-stone-400 dark:border-stone-800">
            Chats
          </p>
          {conversations.length === 0 ? (
            <p className="px-3 py-4 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
              Conversations stay on this device when you start a new one.
            </p>
          ) : (
            <ul className="max-h-80 overflow-y-auto py-1">
              {conversations.map((conversation) => {
                const current = conversation.id === currentId
                const miles = conversation.currentRoute?.distance_miles
                return (
                  <li
                    key={conversation.id}
                    className={cn(
                      'group flex items-center',
                      current ? 'bg-green-50 dark:bg-green-950/40' : 'hover:bg-stone-50 dark:hover:bg-stone-800'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        openConversation(conversation)
                        setOpen(false)
                      }}
                      className="min-w-0 flex-1 px-3 py-2 text-left"
                    >
                      <p className="truncate text-sm font-medium text-stone-800 dark:text-stone-100" title={conversation.title}>
                        {conversation.title}
                      </p>
                      <p className="truncate text-xs text-stone-500 dark:text-stone-400">
                        {current ? 'Current' : formatConversationWhen(conversation.updatedAt)}
                        {miles != null ? ` · ${formatDistance(miles, units)}` : ''}
                        {` · ${conversation.messages.length} message${conversation.messages.length === 1 ? '' : 's'}`}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteConversation(conversation.id)}
                      aria-label={`Delete chat ${conversation.title}`}
                      title="Delete chat"
                      className="mr-2 shrink-0 rounded-full p-1 text-stone-400 hover:bg-stone-200 hover:text-red-600 dark:hover:bg-stone-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

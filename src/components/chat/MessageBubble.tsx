'use client'

import { RotateCcw } from 'lucide-react'
import type { ChatMessage } from '@/lib/types'
import { useAppStore } from '@/lib/store'
import { RoutePipelineLoader } from '@/components/chat/RoutePipelineLoader'
import { cn } from '@/lib/utils'

interface Props {
  message: ChatMessage
}

export function MessageBubble({ message }: Props) {
  const isUser = message.role === 'user'
  const submitPrompt = useAppStore((s) => s.submitPrompt)
  const busy = useAppStore((s) => s.loadingPhase === 'parsing' || s.loadingPhase === 'generating')

  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
          isUser
            ? 'bg-green-600 text-white rounded-br-sm'
            : message.type === 'error'
              ? 'bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200 rounded-bl-sm'
              : message.type === 'warning'
                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200 rounded-bl-sm'
                : 'bg-stone-100 text-stone-900 dark:bg-stone-800 dark:text-stone-100 rounded-bl-sm'
        )}
      >
        {message.isTyping ? (
          <RoutePipelineLoader />
        ) : (
          <>
            {message.understood && message.understood.length > 0 && (
              <ul aria-label="What I understood" className="mb-2 flex flex-wrap gap-1">
                {message.understood.map((label) => (
                  <li
                    key={label}
                    className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-xs text-stone-600 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-300"
                  >
                    {label}
                  </li>
                ))}
              </ul>
            )}
            {message.content}
            {message.retryPrompt && (
              <button
                type="button"
                onClick={() => void submitPrompt(message.retryPrompt!)}
                disabled={busy}
                className="mt-2 flex items-center gap-1.5 rounded-lg border border-red-300 px-2.5 py-1 text-xs font-medium hover:bg-red-100 disabled:opacity-50 dark:border-red-800 dark:hover:bg-red-900"
              >
                <RotateCcw className="h-3 w-3" />
                Try again
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}

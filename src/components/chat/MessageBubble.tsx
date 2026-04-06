import type { ChatMessage } from '@/lib/types'
import { RoutePipelineLoader } from '@/components/chat/RoutePipelineLoader'
import { cn } from '@/lib/utils'

interface Props {
  message: ChatMessage
}

export function MessageBubble({ message }: Props) {
  const isUser = message.role === 'user'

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
        {message.isTyping ? <RoutePipelineLoader /> : message.content}
      </div>
    </div>
  )
}

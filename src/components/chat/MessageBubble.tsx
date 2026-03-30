import type { ChatMessage } from '@/lib/types'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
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
            : 'bg-stone-100 text-stone-900 dark:bg-stone-800 dark:text-stone-100 rounded-bl-sm'
        )}
      >
        {message.isTyping ? <LoadingSpinner label="" /> : message.content}
      </div>
    </div>
  )
}

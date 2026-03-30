'use client'

import { useEffect, useRef } from 'react'
import { useAppStore } from '@/lib/store'
import { MessageBubble } from './MessageBubble'

export function ChatThread() {
  const messages = useAppStore((s) => s.messages)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  if (messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm font-medium text-stone-500 dark:text-stone-400">
          Describe your run and I&apos;ll map the route.
        </p>
        <p className="text-xs text-stone-400 dark:text-stone-500">
          Try &quot;7-mile loop on trails near downtown&quot; or &quot;flat 5k from my house&quot;
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
      {messages.map((msg) => (
        <MessageBubble key={msg.id} message={msg} />
      ))}
      <div ref={bottomRef} />
    </div>
  )
}

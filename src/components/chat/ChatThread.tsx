'use client'

import { useEffect, useRef } from 'react'
import { useAppStore } from '@/lib/store'
import { MessageBubble } from './MessageBubble'

const EXAMPLES = [
  '5-mile loop from here on greenways',
  '45 minute easy run, a restroom halfway',
  'Flat 10k out-and-back on the Monon Trail',
  '8 miles tomorrow at 6am, few stoplights',
]

interface Props {
  /** The area the routing map covers, e.g. "Indiana". */
  coverage?: string
}

export function ChatThread({ coverage }: Props) {
  const messages = useAppStore((s) => s.messages)
  const prefillPrompt = useAppStore((s) => s.prefillPrompt)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  if (messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
          Describe your run and I&apos;ll map the route.
        </p>
        <p className="text-xs text-stone-500 dark:text-stone-400">
          Say how far or how long, where from, and what matters: surface, hills, water, restrooms, shade, roads to
          avoid. I&apos;ll remember preferences you ask me to.
        </p>
        <ul className="flex flex-wrap justify-center gap-1.5">
          {EXAMPLES.map((example) => (
            <li key={example}>
              <button
                type="button"
                onClick={() => prefillPrompt(example)}
                className="rounded-full border border-stone-200 bg-white px-3 py-1 text-xs text-stone-600 transition-colors hover:border-green-500 hover:text-green-700 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300 dark:hover:border-green-500 dark:hover:text-green-300"
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
        {coverage && (
          <p className="text-xs text-stone-400 dark:text-stone-500">Routes are available in {coverage}.</p>
        )}
      </div>
    )
  }

  // Screen readers hear each new reply once, not the whole thread again.
  const last = messages[messages.length - 1]
  const announcement =
    last?.role !== 'assistant' ? '' : last.isTyping ? 'Working on it…' : last.content

  return (
    <div role="log" aria-label="Conversation" aria-live="off" className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
      {messages.map((msg) => (
        <MessageBubble key={msg.id} message={msg} />
      ))}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div ref={bottomRef} />
    </div>
  )
}

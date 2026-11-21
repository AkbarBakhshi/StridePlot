'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { useAppStore } from '@/lib/store'
import { cn } from '@/lib/utils'

const PLACEHOLDERS = [
  '9-mile loop on trails near downtown…',
  '5k from my house, avoid busy roads…',
  'Long run along the canal, mostly flat…',
  'Half marathon route through the parks…',
  'Easy 4 miles through the neighborhoods…',
]

export function PromptInput() {
  const [value, setValue] = useState('')
  const [placeholderIndex, setPlaceholderIndex] = useState(0)
  const [placeholderVisible, setPlaceholderVisible] = useState(true)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const submitPrompt = useAppStore((s) => s.submitPrompt)
  const cancelRequest = useAppStore((s) => s.cancelRequest)
  const draftPrompt = useAppStore((s) => s.draftPrompt)
  const promptFocusToken = useAppStore((s) => s.promptFocusToken)
  const clearDraftPrompt = useAppStore((s) => s.clearDraftPrompt)
  const loadingPhase = useAppStore((s) => s.loadingPhase)
  const conversationId = useAppStore((s) => s.conversationId)

  const isGenerating = loadingPhase === 'parsing' || loadingPhase === 'generating'
  const effectiveValue = draftPrompt ?? value

  // The box is local state. Reset it while rendering when the chat changes, instead of in an effect.
  const [valueConversationId, setValueConversationId] = useState(conversationId)
  if (conversationId !== valueConversationId) {
    setValueConversationId(conversationId)
    setValue('')
  }

  // The box moves between the sidebar and the map dock; keep what was typed when it does.
  const valueRef = useRef(value)
  useEffect(() => {
    valueRef.current = value
  }, [value])
  useEffect(
    () => () => {
      if (valueRef.current.trim()) useAppStore.setState({ draftPrompt: valueRef.current })
    },
    []
  )

  // Auto-focus on desktop only
  useEffect(() => {
    if (window.innerWidth >= 1024) {
      inputRef.current?.focus()
    }
  }, [])

  // Cycle placeholders every 4 seconds
  useEffect(() => {
    if (effectiveValue) return
    const interval = setInterval(() => {
      setPlaceholderVisible(false)
      setTimeout(() => {
        setPlaceholderIndex((i) => (i + 1) % PLACEHOLDERS.length)
        setPlaceholderVisible(true)
      }, 300)
    }, 4000)
    return () => clearInterval(interval)
  }, [effectiveValue])

  useEffect(() => {
    if (promptFocusToken === 0) return
    inputRef.current?.focus()
    const length = (draftPrompt ?? value).length
    inputRef.current?.setSelectionRange(length, length)
  }, [promptFocusToken, draftPrompt, value])

  const handleSubmit = useCallback(() => {
    const trimmed = effectiveValue.trim()
    if (!trimmed || isGenerating) return
    clearDraftPrompt()
    // Sending can unmount this box in the same render (the first message leaves the empty
    // state); forget the text now so it isn't kept as a draft.
    valueRef.current = ''
    setValue('')
    submitPrompt(trimmed)
  }, [effectiveValue, isGenerating, clearDraftPrompt, submitPrompt])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  return (
    <div className="relative px-4 pb-4 pt-2">
      <div
        className={cn(
          'flex items-end gap-2 rounded-2xl border bg-white px-4 py-3 shadow-sm transition-all duration-200 dark:bg-stone-900',
          isGenerating
            ? 'border-green-400 ring-2 ring-green-400/20 animate-pulse'
            : 'border-stone-200 dark:border-stone-700 focus-within:border-green-500 focus-within:ring-2 focus-within:ring-green-500/20'
        )}
      >
        <textarea
          ref={inputRef}
          value={effectiveValue}
          onChange={(e) => {
            if (draftPrompt !== null) clearDraftPrompt()
            setValue(e.target.value)
          }}
          onKeyDown={handleKeyDown}
          disabled={isGenerating}
          rows={1}
          aria-label="Describe your run"
          style={{ resize: 'none', minHeight: '2.5rem', maxHeight: '8rem' }}
          className="flex-1 bg-transparent text-sm text-stone-900 placeholder-transparent outline-none dark:text-stone-50"
          onInput={(e) => {
            const t = e.currentTarget
            t.style.height = 'auto'
            t.style.height = `${Math.min(t.scrollHeight, 128)}px`
          }}
        />
        {!effectiveValue && !isGenerating && (
          <span
            className={cn(
              'pointer-events-none absolute left-8 top-1/2 -translate-y-1/2 text-sm text-stone-400 transition-opacity duration-300 dark:text-stone-500',
              placeholderVisible ? 'opacity-100' : 'opacity-0'
            )}
          >
            {PLACEHOLDERS[placeholderIndex]}
          </span>
        )}
        <button
          type="button"
          onClick={isGenerating ? cancelRequest : handleSubmit}
          disabled={!effectiveValue.trim() && !isGenerating}
          aria-label={isGenerating ? 'Stop generation' : 'Generate route'}
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-all duration-200',
            effectiveValue.trim() || isGenerating
              ? 'scale-100 bg-green-600 text-white hover:bg-green-700'
              : 'scale-95 bg-stone-100 text-stone-400 dark:bg-stone-800'
          )}
        >
          {isGenerating ? (
            <Square className="h-3.5 w-3.5 fill-current" />
          ) : (
            <ArrowUp className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </div>
  )
}

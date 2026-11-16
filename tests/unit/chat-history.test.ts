// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  conversationTitle,
  formatConversationWhen,
  snapshotConversation,
  withConversation,
  type ConversationSnapshot,
  type OpenConversation,
} from '@/lib/chat-history'
import { useChatHistoryStore } from '@/lib/chat-history-store'
import { enableChatHistory, useAppStore } from '@/lib/store'
import type { ChatMessage, LiveRoute } from '@/lib/types'

function message(partial: Partial<ChatMessage> & Pick<ChatMessage, 'role' | 'content'>): ChatMessage {
  return { id: partial.id ?? 'm', timestamp: partial.timestamp ?? 1_000, ...partial }
}

function open(partial: Partial<OpenConversation> = {}): OpenConversation {
  return {
    conversationId: 'c1',
    messages: [],
    currentRoute: null,
    routeAlternatives: [],
    lastParsed: null,
    lastRequest: null,
    routeVariation: 0,
    avoidedSections: [],
    ...partial,
  }
}

describe('conversation snapshots', () => {
  it('titles a chat from the first thing the runner asked', () => {
    const title = conversationTitle(
      [message({ role: 'user', content: '  5 mile loop\non trails  ' }), message({ role: 'assistant', content: 'Here is a route.' })],
      null
    )
    expect(title).toBe('5 mile loop on trails')
  })

  it('drops the typing indicator and skips an empty chat', () => {
    expect(snapshotConversation(open())).toBeNull()
    const snapshot = snapshotConversation(
      open({
        messages: [
          message({ id: 'u', role: 'user', content: 'Easy 4', timestamp: 50 }),
          message({ id: 't', role: 'assistant', content: '', timestamp: 60, isTyping: true }),
        ],
      })
    )
    expect(snapshot?.messages.map((m) => m.id)).toEqual(['u'])
    expect(snapshot?.updatedAt).toBe(50)
    expect(snapshot?.title).toBe('Easy 4')
  })

  it('keeps the newest chats and replaces one that is continued', () => {
    const older = snapshotConversation(open({ conversationId: 'old', messages: [message({ role: 'user', content: 'old', timestamp: 1 })] }))!
    const newer = snapshotConversation(open({ conversationId: 'new', messages: [message({ role: 'user', content: 'new', timestamp: 2 })] }))!
    const continued = snapshotConversation(
      open({ conversationId: 'old', messages: [message({ role: 'user', content: 'old, but longer', timestamp: 3 })] })
    )!
    const list = withConversation(withConversation([older], newer), continued, { maxCount: 2 })
    expect(list.map((c) => c.id)).toEqual(['old', 'new'])
    expect(list[0].title).toBe('old, but longer')
  })

  it('drops the oldest when the saved list gets too large', () => {
    const big = (id: string, timestamp: number): ConversationSnapshot =>
      snapshotConversation(open({ conversationId: id, messages: [message({ role: 'user', content: id.repeat(80), timestamp })] }))!
    const list = [big('a', 1), big('b', 2)].reduce(
      (conversations, incoming) => withConversation(conversations, incoming, { maxChars: 400 }),
      [] as ConversationSnapshot[]
    )
    expect(list.map((c) => c.id)).toEqual(['b'])
  })

  it('says yesterday for a chat from the previous day', () => {
    const now = new Date(2026, 10, 15, 9, 0).getTime()
    const yesterday = new Date(2026, 10, 14, 18, 30).getTime()
    expect(formatConversationWhen(yesterday, now)).toBe('Yesterday')
    expect(formatConversationWhen(now, now)).toMatch(/\d/)
  })
})

describe('chat history in localStorage', () => {
  beforeEach(() => {
    localStorage.clear()
    useChatHistoryStore.setState({ conversations: [], lastSignature: '' })
    useAppStore.setState({
      conversationId: 'c1',
      messages: [],
      currentRoute: null,
      routeAlternatives: [],
      lastParsed: null,
      lastRequest: null,
      routeVariation: 0,
      avoidedSections: [],
      loadingPhase: 'idle',
      draftPrompt: null,
    })
    enableChatHistory()
  })

  function storedTitles(): string[] {
    const raw = localStorage.getItem('runner-route-chats')
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw!) as { state: { conversations: ConversationSnapshot[] } }
    return parsed.state.conversations.map((conversation) => conversation.title)
  }

  it('keeps a chat in localStorage when a new one starts', () => {
    useAppStore.setState({
      messages: [message({ id: 'u', role: 'user', content: '5-mile loop from here', timestamp: 10 })],
    })
    useAppStore.getState().resetConversation()

    expect(useAppStore.getState().messages).toEqual([])
    expect(useAppStore.getState().conversationId).not.toBe('c1')
    expect(storedTitles()).toEqual(['5-mile loop from here'])

    useAppStore.setState({
      messages: [message({ id: 'u2', role: 'user', content: 'Somewhere flat', timestamp: 20 })],
    })
    expect(storedTitles()).toEqual(['Somewhere flat', '5-mile loop from here'])
  })

  it('opens a saved chat back onto the map', () => {
    const route = { id: 'r1', summary: 'Park loop', distance_miles: 4.2 } as LiveRoute
    useAppStore.setState({
      messages: [message({ id: 'u', role: 'user', content: 'Park loop', timestamp: 10 })],
      currentRoute: route,
      routeAlternatives: [route],
    })
    const saved = useChatHistoryStore.getState().conversations[0]
    useAppStore.getState().resetConversation()
    useAppStore.getState().openConversation(saved)

    expect(useAppStore.getState().conversationId).toBe('c1')
    expect(useAppStore.getState().messages.map((m) => m.content)).toEqual(['Park loop'])
    expect(useAppStore.getState().currentRoute?.id).toBe('r1')
  })

  it('removes a chat from localStorage', () => {
    useAppStore.setState({
      messages: [message({ id: 'u', role: 'user', content: 'Delete me', timestamp: 10 })],
    })
    useAppStore.getState().deleteConversation('c1')

    expect(useAppStore.getState().messages).toEqual([])
    expect(useAppStore.getState().conversationId).not.toBe('c1')
    expect(localStorage.getItem('runner-route-chats')).toContain('"conversations":[]')
  })
})

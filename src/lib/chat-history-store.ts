import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import {
  conversationSignature,
  withConversation,
  type ConversationSnapshot,
} from './chat-history'

/**
 * Conversations other than the one on screen. Kept apart from the session store so starting
 * a new chat doesn't erase them, and so every message doesn't rewrite the open session's key
 * with the whole archive.
 */
interface ChatHistoryState {
  conversations: ConversationSnapshot[]
  /** Skips a persist when the open chat hasn't actually changed. Not stored. */
  lastSignature: string
  upsert: (conversation: ConversationSnapshot) => void
  remove: (id: string) => void
}

export const useChatHistoryStore = create<ChatHistoryState>()(
  persist(
    (set, get) => ({
      conversations: [],
      lastSignature: '',

      upsert: (conversation) => {
        const signature = conversationSignature(conversation)
        if (signature === get().lastSignature && get().conversations.some((saved) => saved.id === conversation.id)) {
          return
        }
        set({
          lastSignature: signature,
          conversations: withConversation(get().conversations, conversation),
        })
      },

      remove: (id) =>
        set((state) => ({
          conversations: state.conversations.filter((conversation) => conversation.id !== id),
          lastSignature: state.lastSignature.includes(`"${id}"`) ? '' : state.lastSignature,
        })),
    }),
    {
      name: 'runner-route-chats',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // Rehydrated from AppShell after mount so the server render and first client render match.
      skipHydration: true,
      partialize: (state) => ({ conversations: state.conversations }),
    }
  )
)

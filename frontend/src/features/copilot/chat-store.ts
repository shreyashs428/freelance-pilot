import { create } from 'zustand'
import { isAbortError } from '@/lib/utils'
import { api, ApiError, errorMessage } from '@/lib/api'
import { invalidateScopes, queryClient } from '@/lib/query-client'
import { qk } from '@/lib/query-keys'
import { toolInvalidations } from '@/lib/tools'
import type { AgentEvent, ChatContext, ChatRequest, Conversation, ID, MessageFeedback } from '@/types'
import {
  applyEvent,
  createAssistantMessage,
  createUserMessage,
  hasSavedChanges,
  hydrateMessages,
  type AssistantMessage,
  type UiMessage,
} from './chat-reducer'
import { streamChat } from './stream'

interface ChatState {
  conversationId: ID | null
  messages: UiMessage[]
  streaming: boolean
  loadingHistory: boolean
  historyError: string | null
  lastRequest: ChatRequest | null
  send: (text: string, context?: ChatContext) => Promise<void>
  respond: (actionId: string, approved: boolean, context?: ChatContext) => Promise<void>
  retry: () => Promise<void>
  stop: () => void
  reset: () => void
  load: (id: ID) => Promise<void>
  /** Thumbs up/down on an assistant message (click the same rating again to clear it). */
  rate: (localId: string, feedback: MessageFeedback) => Promise<void>
}

/** Shows a generated/renamed title in the conversation list without waiting for a refetch. */
export function applyTitle(conversationId: ID, title: string) {
  queryClient.setQueryData<Conversation[]>(qk.conversations, (list) =>
    list?.map((c) => (c.id === conversationId && c.titleSource !== 'user' ? { ...c, title, titleSource: 'ai' } : c)),
  )
}

let controller: AbortController | null = null
let runSeq = 0

function abortCurrent() {
  controller?.abort()
  controller = null
}

export const useChatStore = create<ChatState>()((set, get) => {
  const patchMessage = (id: string, fn: (m: AssistantMessage) => AssistantMessage) =>
    set((s) => ({ messages: s.messages.map((m) => (m.id === id && m.role === 'assistant' ? fn(m) : m)) }))

  async function run(request: ChatRequest) {
    abortCurrent()
    const runId = ++runSeq
    const ac = new AbortController()
    controller = ac
    const bubble = createAssistantMessage()
    set((s) => ({ messages: [...s.messages, bubble], streaming: true, lastRequest: request }))

    // The stream must finish with `done` (or `error`, or a `confirm` that ends it). Without one the connection was
    // closed under us and the answer would look complete when it is not.
    let finished = false
    const onEvent = (ev: AgentEvent) => {
      if (runId !== runSeq) return
      if (ev.type === 'done' || ev.type === 'error' || ev.type === 'confirm') finished = true
      if (ev.type === 'conversation') {
        set({ conversationId: ev.conversationId })
        if (ev.messageId) patchMessage(bubble.id, (m) => applyEvent(m, ev))
        return
      }
      if (ev.type === 'title') {
        const id = get().conversationId
        if (id && ev.title) applyTitle(id, ev.title)
        return
      }
      patchMessage(bubble.id, (m) => applyEvent(m, ev))
      if (ev.type === 'tool_result' && ev.ok) {
        const scopes = toolInvalidations(ev.name)
        if (scopes.length) invalidateScopes(queryClient, scopes)
      }
    }

    try {
      await streamChat({ ...request, conversationId: request.conversationId ?? get().conversationId ?? undefined }, {
        signal: ac.signal,
        onEvent,
      })
      if (runId === runSeq)
        patchMessage(bubble.id, (m) => ({
          ...m,
          streaming: false,
          status: null,
          error: finished ? m.error : m.error ?? 'The connection closed before the answer was complete. Please try again.',
        }))
    } catch (err) {
      if (runId !== runSeq) return
      if (isAbortError(err)) {
        patchMessage(bubble.id, (m) => ({ ...m, streaming: false, status: null, stopped: true }))
      } else {
        const message =
          err instanceof ApiError && err.isAiDisabled ? 'The AI copilot is not configured right now.' : errorMessage(err)
        patchMessage(bubble.id, (m) => ({ ...m, streaming: false, status: null, error: message }))
      }
    } finally {
      if (runId === runSeq) {
        controller = null
        set({ streaming: false })
        void queryClient.invalidateQueries({ queryKey: qk.conversations })
      }
    }
  }

  return {
    conversationId: null,
    messages: [],
    streaming: false,
    loadingHistory: false,
    historyError: null,
    lastRequest: null,

    send: async (text, context) => {
      const message = text.trim()
      if (!message || get().streaming) return
      set((s) => ({ messages: [...s.messages, createUserMessage(message)] }))
      await run({ message, context, conversationId: get().conversationId ?? undefined })
    },

    respond: async (actionId, approved, context) => {
      if (get().streaming) return
      set((s) => ({
        messages: s.messages.map((m) =>
          m.role === 'assistant' && m.confirm?.id === actionId
            ? { ...m, confirm: { ...m.confirm, state: approved ? 'approved' : 'cancelled' } }
            : m,
        ),
      }))
      await run({ action: { id: actionId, approved }, context, conversationId: get().conversationId ?? undefined })
    },

    retry: async () => {
      const { lastRequest, messages, streaming } = get()
      if (!lastRequest || streaming) return
      // Drop the failed assistant bubble, then replay the same request.
      const last = messages[messages.length - 1]
      // Replaying a request whose answer already changed data would make those changes twice.
      if (last?.role === 'assistant' && hasSavedChanges(last)) return
      if (last?.role === 'assistant' && (last.error || last.stopped)) set({ messages: messages.slice(0, -1) })
      // The user message is already stored with the answer being replaced: name that answer so the API reuses the
      // message instead of storing it a second time (which the agent then saw twice in its history).
      const retryOf = lastRequest.message && last?.role === 'assistant' ? (last.serverId ?? undefined) : undefined
      const { retryOf: _previous, ...request } = lastRequest
      await run(retryOf ? { ...request, retryOf } : request)
    },

    stop: () => {
      abortCurrent()
    },

    reset: () => {
      abortCurrent()
      runSeq++
      set({ conversationId: null, messages: [], streaming: false, lastRequest: null, historyError: null, loadingHistory: false })
    },

    rate: async (localId, feedback) => {
      const msg = get().messages.find((m) => m.id === localId)
      if (!msg || msg.role !== 'assistant' || !msg.serverId) return
      const previous = msg.feedback
      const next = previous === feedback ? null : feedback
      patchMessage(localId, (m) => ({ ...m, feedback: next }))
      try {
        await api.ai.feedback(msg.serverId, next)
      } catch (err) {
        patchMessage(localId, (m) => ({ ...m, feedback: previous }))
        throw err
      }
    },

    load: async (id) => {
      if (get().conversationId === id && get().messages.length > 0) return
      abortCurrent()
      const seq = ++runSeq
      set({ conversationId: id, messages: [], streaming: false, loadingHistory: true, historyError: null, lastRequest: null })
      try {
        const detail = await queryClient.fetchQuery({ queryKey: qk.conversation(id), queryFn: () => api.ai.conversation(id), staleTime: 0 })
        if (seq !== runSeq) return
        set({ messages: hydrateMessages(detail.messages ?? []), loadingHistory: false })
      } catch (err) {
        if (seq !== runSeq) return
        set({ loadingHistory: false, historyError: errorMessage(err, 'Couldn’t load this conversation') })
      }
    },
  }
})

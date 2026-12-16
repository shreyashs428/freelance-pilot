import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_CHAT_MESSAGE_CHARS } from '@/lib/constants'
import { renderWithProviders, streamResponse } from '@/test/utils'
import type { AgentEvent, ChatMessage } from '@/types'
import { ChatInput } from './chat-input'
import { applyEvents, createAssistantMessage, hydrateMessages, type AssistantMessage } from './chat-reducer'
import { useChatStore } from './chat-store'
import { MessageBubble } from './message-bubble'

const sse = (...events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`)

const confirmEvent = { type: 'confirm', id: 'act1', name: 'delete_task', input: { taskId: 't1' }, summary: 'Delete task “Old draft”' } as const
const msg = (id: string, role: 'user' | 'assistant', content: string, events: AgentEvent[] = []): ChatMessage => ({
  id,
  conversationId: 'c',
  role,
  content,
  events,
  createdAt: '2026-12-16T10:00:00Z',
})

describe('stored confirmations (round 9)', () => {
  const ask = msg('a1', 'assistant', 'I can delete it once you confirm.', [confirmEvent])

  it('shows an approved action as approved after a reload, not as "no longer pending"', () => {
    const ui = hydrateMessages([
      msg('u1', 'user', 'delete the old draft'),
      ask,
      msg('u2', 'user', 'Approved: Delete task “Old draft”'),
      msg('a2', 'assistant', 'Deleted.', [{ type: 'tool_result', id: 'act1', name: 'delete_task', ok: true, summary: 'Deleted task' }]),
    ])
    expect((ui[1] as AssistantMessage).confirm?.state).toBe('approved')
  })

  it('shows a cancelled action as cancelled', () => {
    const ui = hydrateMessages([msg('u1', 'user', 'delete it'), ask, msg('u2', 'user', 'Cancelled: Delete task “Old draft”'), msg('a2', 'assistant', 'Okay.')])
    expect((ui[1] as AssistantMessage).confirm?.state).toBe('cancelled')
  })

  it('does not claim an approval ran when the action never executed, and expires superseded ones', () => {
    const failed = hydrateMessages([
      msg('u1', 'user', 'delete it'),
      ask,
      msg('u2', 'user', 'Approved: Delete task “Old draft”'),
      msg('a2', 'assistant', '', [{ type: 'error', message: 'The AI service is unreachable right now.' }]),
    ])
    expect((failed[1] as AssistantMessage).confirm?.state).toBe('expired')
    const superseded = hydrateMessages([msg('u1', 'user', 'delete it'), ask, msg('u2', 'user', 'never mind, what is due today?')])
    expect((superseded[1] as AssistantMessage).confirm?.state).toBe('expired')
    const open = hydrateMessages([msg('u1', 'user', 'delete it'), ask])
    expect((open[1] as AssistantMessage).confirm?.state).toBe('pending')
  })
})

describe('chat store: incomplete streams and retries after writes (round 9)', () => {
  const fetchMock = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    useChatStore.getState().reset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('flags an answer whose stream closed without done', async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'conversation', conversationId: 'c1' }, { type: 'text', delta: 'Your three most urgent' })))
    await useChatStore.getState().send('what is urgent?')
    const last = useChatStore.getState().messages.at(-1) as AssistantMessage
    expect(last.content).toBe('Your three most urgent')
    expect(last.error).toMatch(/closed before the answer was complete/)
  })

  it('accepts done, error or a confirmation as a proper end', async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'conversation', conversationId: 'c1' }, confirmEvent)))
    await useChatStore.getState().send('delete my old draft')
    expect((useChatStore.getState().messages.at(-1) as AssistantMessage).error).toBeNull()
    fetchMock.mockResolvedValueOnce(streamResponse(sse({ type: 'error', message: 'Provider down' })))
    await useChatStore.getState().send('again')
    expect((useChatStore.getState().messages.at(-1) as AssistantMessage).error).toBe('Provider down')
  })

  it('does not replay a request whose answer already created something', async () => {
    fetchMock.mockResolvedValueOnce(
      streamResponse(
        sse(
          { type: 'conversation', conversationId: 'c1' },
          { type: 'tool_call', id: 'k1', name: 'create_task', input: { title: 'Invoice Acme' } },
          { type: 'tool_result', id: 'k1', name: 'create_task', ok: true, summary: 'Created task' },
          { type: 'error', message: 'The AI provider stopped responding mid-answer.' },
          { type: 'done' },
        ),
      ),
    )
    await useChatStore.getState().send('create a task to invoice Acme')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await useChatStore.getState().retry()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(useChatStore.getState().messages).toHaveLength(2)
  })
})

describe('message bubble after a failure (round 9)', () => {
  const failed = (events: AgentEvent[], extra: Partial<AssistantMessage> = {}): AssistantMessage => ({
    ...applyEvents(createAssistantMessage('b1'), events),
    streaming: false,
    ...extra,
  })
  const write: AgentEvent[] = [
    { type: 'tool_call', id: 'k1', name: 'create_invoice', input: {} },
    { type: 'tool_result', id: 'k1', name: 'create_invoice', ok: true, summary: 'Drafted invoice' },
  ]

  it('offers no Retry once a write step finished, and says why', () => {
    renderWithProviders(<MessageBubble m={failed([...write, { type: 'error', message: 'The AI service is unreachable right now.' }])} onRespond={() => {}} onRetry={() => {}} busy={false} isLast />)
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument()
    expect(screen.getByText(/changes above were already saved/i)).toBeInTheDocument()
  })

  it('offers no Regenerate after stopping an answer that already wrote something', () => {
    renderWithProviders(<MessageBubble m={failed(write, { stopped: true })} onRespond={() => {}} onRetry={() => {}} busy={false} isLast />)
    expect(screen.queryByRole('button', { name: /regenerate/i })).not.toBeInTheDocument()
    expect(screen.getByText(/ask me to continue/i)).toBeInTheDocument()
  })

  it('keeps Retry for read-only answers', () => {
    const reads: AgentEvent[] = [
      { type: 'tool_call', id: 'r1', name: 'list_tasks', input: {} },
      { type: 'tool_result', id: 'r1', name: 'list_tasks', ok: true, summary: '3 tasks' },
      { type: 'error', message: 'Provider down' },
    ]
    renderWithProviders(<MessageBubble m={failed(reads)} onRespond={() => {}} onRetry={() => {}} busy={false} isLast />)
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })
})

describe('chat input length limit (round 9)', () => {
  it('keeps an over-long message in the box with a counter instead of sending it into a 400', () => {
    const onSend = vi.fn()
    renderWithProviders(<ChatInput onSend={onSend} onStop={() => {}} streaming={false} />)
    const box = screen.getByLabelText('Message Copilot')
    const text = 'x'.repeat(MAX_CHAT_MESSAGE_CHARS + 1)
    fireEvent.change(box, { target: { value: text } })
    expect(screen.getByRole('button', { name: /send message/i })).toBeDisabled()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
    expect(box).toHaveValue(text)
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/too long to send/i)).toBeInTheDocument()

    fireEvent.change(box, { target: { value: 'y'.repeat(MAX_CHAT_MESSAGE_CHARS) } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
  })
})

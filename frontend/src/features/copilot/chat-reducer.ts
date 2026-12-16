import { isHiddenTool, toolInvalidations } from '@/lib/tools'
import { uid } from '@/lib/utils'
import type { AgentEvent, ChatMessage, MessageFeedback, PlanStep, RunStats, SourceItem } from '@/types'

export interface ToolStep {
  id: string
  name: string
  input: Record<string, unknown>
  state: 'pending' | 'ok' | 'error'
  summary?: string
  durationMs?: number
}

export interface ConfirmRequest {
  id: string
  name: string
  input: Record<string, unknown>
  summary: string
  /** expired = loaded from history and superseded by later messages. */
  state: 'pending' | 'approved' | 'cancelled' | 'expired'
}

export interface UserMessage {
  id: string
  role: 'user'
  content: string
  createdAt: string
}

export interface AssistantMessage {
  id: string
  role: 'assistant'
  content: string
  steps: ToolStep[]
  sources: SourceItem[]
  status: string | null
  confirm: ConfirmRequest | null
  error: string | null
  provider: string | null
  model: string | null
  /** The agent's plan for a multi-step request (latest `plan` event). */
  plan: PlanStep[] | null
  /** Telemetry of the run (`run` event, or stored with the message). */
  run: RunStats | null
  /** Id of the stored message on the server (feedback); null until the stream announces it. */
  serverId: string | null
  feedback: MessageFeedback | null
  streaming: boolean
  stopped: boolean
  createdAt: string
}

export type UiMessage = UserMessage | AssistantMessage

export function createUserMessage(content: string): UserMessage {
  return { id: uid('msg'), role: 'user', content, createdAt: new Date().toISOString() }
}

export function createAssistantMessage(id = uid('msg')): AssistantMessage {
  return {
    id,
    role: 'assistant',
    content: '',
    steps: [],
    sources: [],
    status: null,
    confirm: null,
    error: null,
    provider: null,
    model: null,
    plan: null,
    run: null,
    serverId: null,
    feedback: null,
    streaming: true,
    stopped: false,
    createdAt: new Date().toISOString(),
  }
}

/** Pure reducer: fold one agent event into the assistant bubble it belongs to. */
export function applyEvent(msg: AssistantMessage, ev: AgentEvent): AssistantMessage {
  switch (ev.type) {
    case 'conversation':
      return ev.messageId ? { ...msg, serverId: ev.messageId } : msg
    case 'title':
      return msg
    case 'plan':
      return { ...msg, plan: Array.isArray(ev.steps) ? ev.steps : msg.plan }
    case 'run': {
      const { type: _type, ...run } = ev
      return { ...msg, run }
    }
    case 'start':
      // May arrive again after a provider fallback: the latest one wins, same bubble.
      return { ...msg, provider: ev.provider, model: ev.model, error: null }
    case 'status':
      return { ...msg, status: ev.text }
    case 'text':
      return { ...msg, content: msg.content + ev.delta, status: null }
    case 'tool_call': {
      if (isHiddenTool(ev.name)) return { ...msg, status: null }
      const existing = msg.steps.find((s) => s.id === ev.id)
      const steps = existing
        ? msg.steps.map((s) => (s.id === ev.id ? { ...s, name: ev.name, input: ev.input ?? {} } : s))
        : [...msg.steps, { id: ev.id, name: ev.name, input: ev.input ?? {}, state: 'pending' as const }]
      return { ...msg, steps, status: null }
    }
    case 'tool_result': {
      if (isHiddenTool(ev.name)) return msg
      const state = ev.ok ? ('ok' as const) : ('error' as const)
      const found = msg.steps.some((s) => s.id === ev.id)
      const durationMs = typeof ev.durationMs === 'number' ? ev.durationMs : undefined
      const steps = found
        ? msg.steps.map((s) => (s.id === ev.id ? { ...s, state, summary: ev.summary, durationMs } : s))
        : [...msg.steps, { id: ev.id, name: ev.name, input: {}, state, summary: ev.summary, durationMs }]
      // An approved confirmation resolves through a tool_result with the same id.
      const confirm = msg.confirm && msg.confirm.id === ev.id ? { ...msg.confirm, state: 'approved' as const } : msg.confirm
      return { ...msg, steps, confirm }
    }
    case 'sources': {
      const byRef = new Map(msg.sources.map((s) => [s.ref, s]))
      for (const item of ev.items ?? []) byRef.set(item.ref, item)
      return { ...msg, sources: [...byRef.values()].sort((a, b) => a.ref - b.ref) }
    }
    case 'confirm':
      return {
        ...msg,
        status: null,
        confirm: { id: ev.id, name: ev.name, input: ev.input ?? {}, summary: ev.summary, state: 'pending' },
      }
    case 'error':
      return { ...msg, error: ev.message || 'Something went wrong', status: null, streaming: false }
    case 'done':
      return { ...msg, status: null, streaming: false }
    default:
      return msg
  }
}

export function applyEvents(msg: AssistantMessage, events: AgentEvent[]) {
  return events.reduce(applyEvent, msg)
}

/**
 * True when an answer already changed data (a write step finished): replaying the request after it failed or was
 * stopped would repeat those writes (a second task, a second invoice), so the UI offers "continue" instead.
 */
export function hasSavedChanges(m: AssistantMessage): boolean {
  return m.steps.some((s) => s.state === 'ok' && toolInvalidations(s.name).length > 0)
}

/**
 * How a stored confirmation was answered. The backend records the decision as the next user turn
 * (`Approved: <summary>` / `Cancelled: <summary>`); an approval only counts once the action actually ran, i.e. the
 * answer after it carries a `tool_result` with the confirmation's id.
 */
function storedDecision(messages: ChatMessage[], index: number, confirm: ConfirmRequest): ConfirmRequest['state'] {
  const next = messages[index + 1]
  const label = confirm.summary || confirm.name
  if (next?.role !== 'user') return 'expired'
  if (next.content === `Cancelled: ${label}`) return 'cancelled'
  if (next.content === `Approved: ${label}`) {
    const ran = messages
      .slice(index + 2)
      .some((m) => m.role === 'assistant' && (m.events ?? []).some((e) => e.type === 'tool_result' && e.id === confirm.id))
    if (ran) return 'approved'
  }
  return 'expired'
}

/** Rebuild UI messages from stored history, including tool steps / sources / confirms. */
export function hydrateMessages(messages: ChatMessage[]): UiMessage[] {
  return messages.map((m, index) => {
    if (m.role === 'user') return { id: m.id, role: 'user', content: m.content, createdAt: m.createdAt }
    const events = Array.isArray(m.events) ? m.events : []
    // Stored `content` is authoritative; text deltas are only used if content is missing.
    const replay = m.content ? events.filter((e) => e.type !== 'text') : events
    let msg = applyEvents({ ...createAssistantMessage(m.id), createdAt: m.createdAt }, replay)
    msg = {
      ...msg,
      content: m.content || msg.content,
      streaming: false,
      status: null,
      serverId: m.id,
      run: m.run ?? msg.run,
      feedback: m.feedback ?? null,
    }
    if (msg.confirm?.state === 'pending' && index < messages.length - 1) {
      msg = { ...msg, confirm: { ...msg.confirm, state: storedDecision(messages, index, msg.confirm) } }
    }
    // Steps never resolved in history: show them as finished rather than spinning forever.
    msg = { ...msg, steps: msg.steps.map((s) => (s.state === 'pending' ? { ...s, state: 'ok' as const } : s)) }
    return msg
  })
}

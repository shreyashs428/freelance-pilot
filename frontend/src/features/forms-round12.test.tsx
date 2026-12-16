// Round 12 (bug round 7): forms, validation and keyboard handling in the create/edit dialogs.
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TagInput } from '@/components/tag-input'
import { Dialog, Field, Input } from '@/components/ui'
import { InvoiceComposer } from '@/features/invoices/invoice-composer'
import { MarkPaidDialog } from '@/features/invoices/invoice-detail-page'
import { DocEditorDialog } from '@/features/knowledge/doc-editor-dialog'
import { ProjectFormDialog } from '@/features/projects/project-form-dialog'
import { ActivityComposer } from '@/features/prospects/activity-timeline'
import { ProspectFormDialog } from '@/features/prospects/prospect-form-dialog'
import SettingsPage from '@/features/settings/settings-page'
import { parseEstimate } from '@/features/tasks/estimate'
import { QuickAdd } from '@/features/tasks/quick-add'
import { TaskDrawer } from '@/features/tasks/task-drawer'
import { TaskFormDialog } from '@/features/tasks/task-form-dialog'
import { TemplateDialog } from '@/features/templates/template-dialog'
import { ManualEntryDialog } from '@/features/time/time-page'
import { rebaseForm } from '@/lib/form-sync'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import { makeQueryClient } from '@/test/utils'
import type { InvoiceDetail, Prospect, TaskDetail, User } from '@/types'

type Call = { method: string; path: string; body: unknown }
const calls: Call[] = []
type Route = (method: string, path: string, body: unknown) => Response | Promise<Response> | undefined

const json = (body: unknown, status = 200) => new Response(body === null ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const never = () => new Promise<Response>(() => {})

/** Records every request; `route` answers what a test cares about, other reads get an empty list. */
function stubApi(route: Route = () => undefined) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const path = new URL(url, 'http://x').pathname.replace(/^\/api/, '')
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    const answer = await route(method, path, body)
    if (answer) return answer
    if (path === '/ai/status') return json({ enabled: false, providers: [], primary: null })
    if (path === '/time-entries/running') return json(null)
    return method === 'GET' ? json([]) : json({ ok: true })
  })
}
const writes = () => calls.filter((c) => c.method !== 'GET')

function wrap(client: QueryClient = makeQueryClient()) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="always">
        <MemoryRouter>{children}</MemoryRouter>
      </MotionConfig>
    </QueryClientProvider>
  )
}
const mount = (ui: ReactNode, client?: QueryClient) => render(ui, { wrapper: wrap(client) })

const USER: User = {
  id: 'u1', name: 'Sam Lee', email: 'sam@example.com', hourlyRate: 100, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null,
  paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '2026-01-01T00:00:00Z',
}

function taskDetail(over: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: 't1', title: 'Write proposal', description: null, status: 'todo', priority: 'medium', dueDate: null, estimateMinutes: null, projectId: null, prospectId: null, parentId: null,
    tags: [], position: 0, completedAt: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', projectName: null, prospectName: null,
    subtaskCount: 0, subtaskDoneCount: 0, trackedMinutes: 0, recurrence: null, recurrenceLabel: null, nextOccurrence: null, subtasks: [], ...over,
  } as TaskDetail
}

function prospect(over: Partial<Prospect> = {}): Prospect {
  return {
    id: 'p1', name: 'Jane Cooper', company: 'Acme', email: null, phone: null, website: null, source: 'referral', stage: 'lead', value: 5000, probability: 10, tags: [],
    notes: null, lastContactedAt: null, lostReason: null, position: 0, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', score: 50,
    nextFollowUpAt: null, openTaskCount: 0, expectedCloseDate: null, stageChangedAt: '2026-12-01T00:00:00Z', daysInStage: 1, stale: null, ...over,
  }
}

const field = (label: RegExp | string) => screen.getByLabelText(label) as HTMLInputElement

beforeEach(() => {
  calls.length = 0
  useAuthStore.setState({ token: 'tok', user: USER })
})
afterEach(() => {
  useUiStore.setState({ taskId: null, create: null })
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('task drawer saves without relying on blur', () => {
  async function openDrawer(task = taskDetail()) {
    stubApi((method, path) => (method === 'GET' && path === '/tasks/t1' ? json(task) : method === 'PATCH' ? json({ ...task }) : undefined))
    mount(<TaskDrawer />)
    act(() => useUiStore.getState().openTask('t1'))
    await screen.findByLabelText('Task title')
  }

  it('a description typed and closed with Escape is saved', async () => {
    await openDrawer()
    const box = screen.getByPlaceholderText('Add more detail…')
    fireEvent.change(box, { target: { value: 'Scope: three pages' } })
    // Escape goes straight to the drawer's focus trap; no blur reaches the textarea first.
    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() => expect(writes()).toEqual([{ method: 'PATCH', path: '/tasks/t1', body: { description: 'Scope: three pages' } }]))
  })

  it('a title and an estimate still being edited are saved when the close button is used', async () => {
    await openDrawer()
    fireEvent.change(field('Task title'), { target: { value: 'Write the proposal' } })
    fireEvent.change(field('Estimate (minutes)'), { target: { value: '90' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }))
    await waitFor(() => expect(writes()).toHaveLength(2))
    expect(writes().map((c) => c.body)).toEqual([{ title: 'Write the proposal' }, { estimateMinutes: 90 }])
  })

  it('saves a blurred edit once, not again on close', async () => {
    await openDrawer()
    const box = screen.getByPlaceholderText('Add more detail…')
    fireEvent.change(box, { target: { value: 'Once' } })
    fireEvent.blur(box)
    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() => expect(writes()).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(writes()).toHaveLength(1)
  })

  it('an estimate the API would refuse is flagged and not sent', async () => {
    await openDrawer()
    const est = field('Estimate (minutes)')
    fireEvent.change(est, { target: { value: '7.5' } })
    fireEvent.blur(est)
    expect(await screen.findByText('Use whole minutes')).toBeInTheDocument()
    expect(est).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(est, { target: { value: '-15' } })
    fireEvent.blur(est)
    expect(await screen.findByText('Enter 0 or more minutes')).toBeInTheDocument()
    expect(writes()).toEqual([])
  })

  it('an emptied title goes back to the saved title instead of staying blank', async () => {
    await openDrawer()
    const title = field('Task title')
    fireEvent.change(title, { target: { value: '   ' } })
    fireEvent.blur(title)
    expect(title.value).toBe('Write proposal')
    expect(writes()).toEqual([])
  })
})

describe('estimates and limits', () => {
  it('parseEstimate accepts whole minutes in the API range only', () => {
    expect(parseEstimate('')).toEqual({ ok: true, value: null })
    expect(parseEstimate('45')).toEqual({ ok: true, value: 45 })
    expect(parseEstimate('7.5').ok).toBe(false)
    expect(parseEstimate('-1').ok).toBe(false)
    expect(parseEstimate('100001').ok).toBe(false)
  })

  it('the new-task form refuses a fractional estimate instead of sending it', async () => {
    stubApi()
    mount(<TaskFormDialog open onClose={() => {}} />)
    fireEvent.change(field(/^Title/), { target: { value: 'Call Acme' } })
    fireEvent.change(field('Estimate (minutes)'), { target: { value: '12.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
    expect(await screen.findByText('Use whole minutes')).toBeInTheDocument()
    expect(writes()).toEqual([])
    fireEvent.change(field('Estimate (minutes)'), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0].body).toMatchObject({ title: 'Call Acme', estimateMinutes: 30 })
  })
})

describe('prospect edit dialog and probability', () => {
  const editAndSave = async (p: Prospect, change: () => void) => {
    stubApi((method) => (method === 'PATCH' ? json(p) : undefined))
    mount(<ProspectFormDialog open onClose={() => {}} prospect={p} />)
    change()
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  }

  it('moving a deal to another stage applies that stage’s probability (the field was not touched)', async () => {
    await editAndSave(prospect({ stage: 'lead', probability: 10 }), () => fireEvent.change(field('Stage'), { target: { value: 'won' } }))
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0].body).toMatchObject({ stage: 'won' })
    expect(writes()[0].body).not.toHaveProperty('probability')
  })

  it('an emptied probability means the stage default', async () => {
    await editAndSave(prospect({ stage: 'proposal', probability: 35 }), () => fireEvent.change(field(/Probability/), { target: { value: '' } }))
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0].body).toMatchObject({ probability: 60 })
  })

  it('a typed probability is kept, and a fractional one is refused', async () => {
    await editAndSave(prospect(), () => fireEvent.change(field(/Probability/), { target: { value: '33.5' } }))
    expect(await screen.findByText('Enter a whole number from 0 to 100')).toBeInTheDocument()
    expect(writes()).toEqual([])
    fireEvent.change(field(/Probability/), { target: { value: '35' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0].body).toMatchObject({ probability: 35 })
  })
})

describe('settings cards keep unsaved edits', () => {
  it('saving another card does not wipe what is being typed in the profile or billing card', async () => {
    stubApi((_m, path) => (path === '/onboarding' ? json({ dismissed: false, completed: 0, total: 5, allDone: false, steps: [] }) : undefined))
    mount(<SettingsPage />)
    const name = await screen.findByLabelText(/^Name/)
    fireEvent.change(name, { target: { value: 'Samantha Lee' } })
    const terms = field('Tax / VAT ID')
    fireEvent.change(terms, { target: { value: 'DE123' } })
    // Another card (the income goal) saves: the user record changes.
    act(() => useAuthStore.getState().setUser({ ...USER, monthlyIncomeGoal: 9000, businessName: 'Lee Studio' }))
    expect(field(/^Name/).value).toBe('Samantha Lee')
    expect(field('Tax / VAT ID').value).toBe('DE123')
    // Fields that were not edited follow the new record.
    expect(field('Business name').value).toBe('Lee Studio')
  })

  it('rebaseForm keeps edited fields and refreshes untouched ones', () => {
    expect(rebaseForm({ a: 'edited', b: '1' }, { a: 'x', b: '1' }, { a: 'y', b: '2' })).toEqual({ a: 'edited', b: '2' })
  })
})

describe('dialogs that reopen or hide their errors', () => {
  it('the manual time dialog starts empty each time it opens', () => {
    stubApi()
    function Host() {
      const [open, setOpen] = useState(true)
      return (
        <>
          <button onClick={() => setOpen((o) => !o)}>toggle</button>
          <ManualEntryDialog open={open} onClose={() => setOpen(false)} />
        </>
      )
    }
    mount(<Host />)
    fireEvent.change(field('Description'), { target: { value: 'Client call' } })
    fireEvent.change(field('From'), { target: { value: '13:00' } })
    fireEvent.click(screen.getByText('toggle'))
    fireEvent.click(screen.getByText('toggle'))
    expect(field('Description').value).toBe('')
    expect(field('From').value).toBe('09:00')
  })

  it('saving a document from the preview tab shows why it was not saved', async () => {
    stubApi()
    mount(<DocEditorDialog open onClose={() => {}} />)
    fireEvent.change(field(/^Title/), { target: { value: 'Rate card' } })
    fireEvent.click(screen.getByRole('tab', { name: /Preview/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }))
    expect(await screen.findByText('Add some content')).toBeInTheDocument()
    expect(writes()).toEqual([])
  })

  it('a template that fails to render says so instead of loading for ever', async () => {
    stubApi((method, path) => {
      if (path === '/templates') return json({ templates: [{ id: 'tp1', title: 'Intro', subject: null, variables: [] }] })
      if (method === 'POST' && path === '/templates/render') return json({ message: 'Internal server error' }, 500)
    })
    mount(<TemplateDialog open onClose={() => {}} prospect={{ id: 'p1', name: 'Jane', email: null }} />)
    expect(await screen.findByText('Couldn’t load this template')).toBeInTheDocument()
  })

  it('a template list that fails to load is not shown as “No templates yet”', async () => {
    stubApi((_m, path) => (path === '/templates' ? json({ message: 'down' }, 500) : undefined))
    mount(<TemplateDialog open onClose={() => {}} prospect={{ id: 'p1', name: 'Jane', email: null }} />)
    expect(await screen.findByText('Couldn’t load your templates')).toBeInTheDocument()
    expect(screen.queryByText('No templates yet')).not.toBeInTheDocument()
  })
})

describe('no double submits from the keyboard', () => {
  it('Enter pressed again while the quick-add request is out adds the task once', async () => {
    stubApi((method) => (method === 'POST' ? never() : undefined))
    mount(<QuickAdd />)
    const input = screen.getByLabelText(/Quick add task/)
    fireEvent.change(input, { target: { value: 'Send invoice' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.keyDown(input, { key: 'Enter' })
    await new Promise((r) => setTimeout(r, 20))
    expect(writes()).toHaveLength(1)
  })

  it('Ctrl+Enter pressed again while an activity is being logged logs it once', async () => {
    stubApi((method) => (method === 'POST' ? never() : undefined))
    mount(<ActivityComposer prospectId="p1" />)
    const box = screen.getByLabelText('Activity details')
    fireEvent.change(box, { target: { value: 'Called, left a message' } })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(writes()).toHaveLength(1)
  })
})

describe('input method (IME) composition', () => {
  it('Enter that confirms a composition does not add the task', async () => {
    stubApi()
    mount(<QuickAdd />)
    const input = screen.getByLabelText(/Quick add task/)
    fireEvent.change(input, { target: { value: 'みつもり' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 }) // Safari
    await new Promise((r) => setTimeout(r, 20))
    expect(writes()).toEqual([])
  })

  it('Enter that confirms a composition does not commit a half-typed tag', () => {
    const onChange = vi.fn()
    render(<TagInput value={[]} onChange={onChange} />)
    const input = screen.getByPlaceholderText('Add tag…')
    fireEvent.change(input, { target: { value: 'でざいん' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('Escape that cancels a composition does not close the dialog', () => {
    const onClose = vi.fn()
    render(
      <Dialog open onClose={onClose} title="New task">
        <input aria-label="Title" />
      </Dialog>,
    )
    fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'Escape', isComposing: true })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Escape runs the dialog’s current close handler, not the one from when it opened', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<Dialog open onClose={first} title="T" />)
    rerender(<Dialog open onClose={second} title="T" />)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})

describe('labels and errors in the right place', () => {
  it('a required field is announced as required', () => {
    render(
      <Field label="Title" required>
        <Input />
      </Field>,
    )
    expect(screen.getByLabelText(/Title/)).toHaveAttribute('aria-required', 'true')
  })

  it('a due date before the start date is reported on the due date, not on the name', async () => {
    stubApi()
    mount(<ProjectFormDialog open onClose={() => {}} />)
    fireEvent.change(field(/^Name/), { target: { value: 'Website' } })
    fireEvent.change(field('Start date'), { target: { value: '2026-12-20' } })
    fireEvent.change(field('Due date'), { target: { value: '2026-12-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await screen.findByText('Due date must be on or after the start date')
    expect(field('Due date')).toHaveAttribute('aria-invalid', 'true')
    expect(field(/^Name/)).not.toHaveAttribute('aria-invalid')
    expect(writes()).toEqual([])
  })

  it('the invoice composer refuses a negative discount and a malformed client email', async () => {
    stubApi()
    mount(<InvoiceComposer open onClose={() => {}} />)
    fireEvent.change(field(/^Name/), { target: { value: 'Acme' } })
    fireEvent.change(field('Email'), { target: { value: 'billing@acme' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }))
    fireEvent.change(field('Line 1 description'), { target: { value: 'Design' } })
    fireEvent.change(field('Line 1 unit price'), { target: { value: '500' } })
    fireEvent.change(field('Discount'), { target: { value: '-50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }))
    expect(await screen.findByText('Enter 0 or more')).toBeInTheDocument()
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument()
    expect(writes()).toEqual([])
  })

  it('Enter in the payment date records the payment', async () => {
    const inv = { id: 'i1', number: 'INV-2026-0001', total: 100, currency: 'USD', clientName: 'Acme', clientCompany: null } as InvoiceDetail
    stubApi((method) => (method === 'PATCH' ? json({ ...inv, status: 'paid' }) : undefined))
    mount(<MarkPaidDialog open onClose={() => {}} invoice={inv} />)
    const date = field('Payment received on')
    fireEvent.submit(date.closest('form')!)
    await waitFor(() => expect(writes()).toHaveLength(1))
    expect(writes()[0].body).toMatchObject({ status: 'paid' })
  })
})

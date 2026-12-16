import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ConfirmRequest } from './chat-reducer'
import { ConfirmCard } from './confirm-card'

const base: ConfirmRequest = { id: 'act1', name: 'delete_task', input: { taskId: 't1' }, summary: 'Delete task “Old draft”', state: 'pending' }

describe('ConfirmCard', () => {
  it('shows the summary and calls onRespond(true) on Approve', () => {
    const onRespond = vi.fn()
    render(<ConfirmCard confirm={base} onRespond={onRespond} />)
    expect(screen.getByText('Delete task “Old draft”')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /approve/i }))
    expect(onRespond).toHaveBeenCalledWith(true)
  })

  it('calls onRespond(false) on Cancel', () => {
    const onRespond = vi.fn()
    render(<ConfirmCard confirm={base} onRespond={onRespond} />)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onRespond).toHaveBeenCalledWith(false)
  })

  it('shows the resolved state without buttons', () => {
    render(<ConfirmCard confirm={{ ...base, state: 'cancelled' }} onRespond={() => {}} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('Cancelled')).toBeInTheDocument()
  })

  it('disables the buttons while another response is streaming', () => {
    render(<ConfirmCard confirm={base} onRespond={() => {}} disabled />)
    expect(screen.getByRole('button', { name: /approve/i })).toBeDisabled()
  })
})

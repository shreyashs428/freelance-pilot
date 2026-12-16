import { fireEvent, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@/test/utils'
import type { RecurrenceInput } from '@/types'
import { RecurrencePicker } from './recurrence-picker'

function Harness({ onChange }: { onChange: (r: RecurrenceInput | null) => void }) {
  const [value, setValue] = useState<RecurrenceInput | null>(null)
  return (
    <RecurrencePicker
      value={value}
      dueDate="2026-12-16"
      onChange={(r) => {
        setValue(r)
        onChange(r)
      }}
    />
  )
}

describe('RecurrencePicker', () => {
  it('picks presets, edits a custom rule and previews the next dates', () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const select = screen.getByLabelText('Repeat')
    fireEvent.change(select, { target: { value: 'weekly' } })
    expect(onChange).toHaveBeenLastCalledWith({ freq: 'weekly', interval: 1, weekdays: [3] })
    expect(screen.getByText(/weekly on wed\./i)).toBeInTheDocument()

    fireEvent.change(select, { target: { value: 'custom' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fri' }))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ freq: 'weekly', weekdays: [3, 5] }))
    expect(screen.getByText(/weekly on wed, fri\./i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fri' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.change(select, { target: { value: 'none' } })
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(screen.queryByText(/upcoming/i)).not.toBeInTheDocument()
  })
})

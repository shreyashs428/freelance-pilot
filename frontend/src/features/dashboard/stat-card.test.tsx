import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StatCard } from './stat-card'

describe('StatCard', () => {
  it('renders the label, formatted value and delta', () => {
    render(<StatCard label="Pipeline value" value={18250} format={(v) => `$${Math.round(v).toLocaleString('en-US')}`} delta={{ label: '2 overdue', positive: false }} hint="6 deals" />)
    expect(screen.getByText('Pipeline value')).toBeInTheDocument()
    // Reduced motion (test setup) → the count-up jumps straight to the target.
    expect(screen.getByLabelText('Pipeline value: $18,250')).toHaveTextContent('$18,250')
    expect(screen.getByText('2 overdue')).toBeInTheDocument()
    expect(screen.getByText('6 deals')).toBeInTheDocument()
  })
})

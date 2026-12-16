// Round 13: CSV files saved by Windows tools (Excel "CSV (Comma delimited)" is Windows-1252,
// "Unicode Text" is UTF-16 with a byte-order mark) are imported with their accents intact.
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '@/app/routes'
import { queryClient } from '@/lib/query-client'
import { mockFetch } from '@/mocks/server'
import { useAuthStore } from '@/stores/auth'
import { decodeTextBytes, readTextFile } from './import-export/decode'

/** "Name,Company\nJürgen Müller,Café Größe €\n" as Excel writes it on Windows (Windows-1252). */
const CP1252 = new Uint8Array([
  ...new TextEncoder().encode('Name,Company\nJ'), 0xfc, ...new TextEncoder().encode('rgen M'), 0xfc, ...new TextEncoder().encode('ller,Caf'), 0xe9,
  ...new TextEncoder().encode(' Gr'), 0xf6, 0xdf, 0x65, 0x20, 0x80, 0x0a,
])

function utf16le(text: string): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2)
  out[0] = 0xff
  out[1] = 0xfe
  for (let i = 0; i < text.length; i++) {
    out[2 + i * 2] = text.charCodeAt(i) & 0xff
    out[3 + i * 2] = text.charCodeAt(i) >> 8
  }
  return out
}

describe('decodeTextBytes', () => {
  it('reads Windows-1252 files instead of replacing their accents with �', () => {
    expect(decodeTextBytes(CP1252)).toBe('Name,Company\nJürgen Müller,Café Größe €\n')
  })

  it('reads UTF-16 files with a byte-order mark (Excel "Unicode Text")', () => {
    expect(decodeTextBytes(utf16le('Name\tCompany\r\nZoë\tÅkerberg\r\n'))).toBe('Name\tCompany\r\nZoë\tÅkerberg\r\n')
  })

  it('keeps reading UTF-8 (with or without a BOM) as before', async () => {
    expect(decodeTextBytes(new TextEncoder().encode('﻿Name\nRenée'))).toBe('Name\nRenée')
    expect(await readTextFile(new Blob([new TextEncoder().encode('Name\n東京')]))).toBe('Name\n東京')
  })
})

describe('CSV import wizard with a Windows file', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => mockFetch(String(input), init ?? {}))
    useAuthStore.getState().setAuth('mock-token', { id: 'u1', name: 'Alex Rivera', email: 'demo@freelancepilot.app', hourlyRate: 95, currency: 'USD', timezone: 'UTC', businessName: null, businessAddress: null, taxId: null, paymentInstructions: null, defaultTaxRate: 0, paymentTermsDays: 14, monthlyIncomeGoal: null, createdAt: '2026-01-01T00:00:00Z' })
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    useAuthStore.getState().logout()
  })

  it('shows the names of a Windows-1252 file with their accents', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/prospects?view=table'] })
    const view = render(
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="always">
          <RouterProvider router={router} />
          <Toaster />
        </MotionConfig>
      </QueryClientProvider>,
    )
    await screen.findByText('Grace Kim', {}, { timeout: 4000 })
    fireEvent.click(screen.getByRole('button', { name: /import or export/i }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /import from csv/i }))
    const dialog = await screen.findByRole('dialog', { name: /import prospects/i })
    const file = new File([CP1252], 'export.csv', { type: 'text/csv' })
    fireEvent.change(within(dialog).getByLabelText('CSV file'), { target: { files: [file] } })
    fireEvent.click(await within(dialog).findByRole('button', { name: /review rows/i }, { timeout: 4000 }))
    expect(await within(dialog).findByText('Jürgen Müller', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(within(dialog).queryByText(/�/)).not.toBeInTheDocument()
    view.unmount()
  }, 15_000)
})

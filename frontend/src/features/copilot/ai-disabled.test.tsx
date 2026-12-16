import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarContent } from '@/app/sidebar'
import { AI_DISABLED_STATUS } from '@/features/ai/hooks'
import { qk } from '@/lib/query-keys'
import { makeQueryClient, renderWithProviders } from '@/test/utils'
import { CopilotLauncher } from './copilot-launcher'

describe('AI-disabled mode', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline')))))
  afterEach(() => vi.unstubAllGlobals())

  it('shows the copilot launcher and nav item when AI is enabled', () => {
    const client = makeQueryClient()
    client.setQueryData(qk.aiStatus, { enabled: true, providers: ['claude'], primary: 'claude' })
    renderWithProviders(
      <>
        <SidebarContent collapsed={false} />
        <CopilotLauncher />
      </>,
      { client },
    )
    expect(screen.getByRole('button', { name: /open ai copilot/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /copilot/i })).toBeInTheDocument()
  })

  it('hides every copilot entry point when AI is disabled', () => {
    const client = makeQueryClient()
    client.setQueryData(qk.aiStatus, AI_DISABLED_STATUS)
    renderWithProviders(
      <>
        <SidebarContent collapsed={false} />
        <CopilotLauncher />
      </>,
      { client },
    )
    expect(screen.queryByRole('button', { name: /open ai copilot/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /copilot/i })).not.toBeInTheDocument()
    // The rest of the app is still there.
    expect(screen.getByRole('link', { name: /tasks/i })).toBeInTheDocument()
  })

  it('treats an unreachable status endpoint as disabled', async () => {
    renderWithProviders(<CopilotLauncher />)
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByRole('button', { name: /open ai copilot/i })).not.toBeInTheDocument()
  })
})

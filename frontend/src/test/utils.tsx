import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderOptions } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import type { ReactElement, ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'

export function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } })
}

export function renderWithProviders(ui: ReactElement, { route = '/', client = makeQueryClient(), ...opts }: { route?: string; client?: QueryClient } & RenderOptions = {}) {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="always">
        <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
      </MotionConfig>
    </QueryClientProvider>
  )
  return { client, ...render(ui, { wrapper: Wrapper, ...opts }) }
}

/** Build a fetch Response whose body streams the given string chunks. */
export function streamResponse(chunks: string[], init: ResponseInit = { status: 200, headers: { 'Content-Type': 'text/event-stream' } }) {
  const enc = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c))
      controller.close()
    },
  })
  return new Response(body, init)
}

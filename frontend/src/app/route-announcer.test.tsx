import { act, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { pageNameFromTitle, useDocumentTitle } from '@/hooks/use-document-title'
import { RouteAnnouncer } from './route-announcer'

describe('RouteAnnouncer', () => {
  it('extracts the page name from the document title', () => {
    expect(pageNameFromTitle('Tasks · FreelancePilot')).toBe('Tasks')
    expect(pageNameFromTitle('FreelancePilot')).toBe('FreelancePilot')
    expect(pageNameFromTitle('')).toBe('FreelancePilot')
  })

  it('stays quiet on first render and announces later navigations', async () => {
    const Titled = ({ title }: { title: string }) => {
      useDocumentTitle(title)
      return <p>{title}</p>
    }
    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: (
            <>
              <RouteAnnouncer delay={0} />
              <Outlet />
            </>
          ),
          children: [
            { index: true, element: <Titled title="Dashboard" /> },
            { path: 'tasks', element: <Titled title="Tasks" /> },
          ],
        },
      ],
      { initialEntries: ['/'] },
    )
    render(<RouterProvider router={router} />)
    await act(async () => new Promise((r) => setTimeout(r, 10)))
    expect(screen.getByRole('status')).toHaveTextContent('')
    await act(async () => {
      await router.navigate('/tasks')
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Tasks page'))
  })
})

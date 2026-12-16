import type { RouteObject } from 'react-router-dom'
import { LoginPage } from '@/features/auth/login-page'
import { RegisterPage } from '@/features/auth/register-page'
import { AppLayout } from './app-layout'
import { NotFoundPage } from './not-found'
import { ProtectedRoute, PublicOnlyRoute } from './protected-route'
import { RouteError } from './route-error'

const page = (loader: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await loader()).default })

export const routes: RouteObject[] = [
  {
    path: '/login',
    element: (
      <PublicOnlyRoute>
        <LoginPage />
      </PublicOnlyRoute>
    ),
  },
  {
    path: '/register',
    element: (
      <PublicOnlyRoute>
        <RegisterPage />
      </PublicOnlyRoute>
    ),
  },
  {
    path: '/',
    element: (
      <ProtectedRoute>
        <AppLayout />
      </ProtectedRoute>
    ),
    errorElement: <RouteError />,
    children: [
      { index: true, lazy: page(() => import('@/features/dashboard/dashboard-page')) },
      { path: 'tasks', lazy: page(() => import('@/features/tasks/tasks-page')) },
      { path: 'calendar', lazy: page(() => import('@/features/calendar/calendar-page')) },
      { path: 'prospects', lazy: page(() => import('@/features/prospects/prospects-page')) },
      { path: 'prospects/:id', lazy: page(() => import('@/features/prospects/prospect-detail-page')) },
      { path: 'pipeline', lazy: page(() => import('@/features/pipeline/pipeline-page')) },
      { path: 'follow-ups', lazy: page(() => import('@/features/follow-ups/follow-ups-page')) },
      { path: 'projects', lazy: page(() => import('@/features/projects/projects-page')) },
      { path: 'projects/:id', lazy: page(() => import('@/features/projects/project-detail-page')) },
      { path: 'time', lazy: page(() => import('@/features/time/time-page')) },
      { path: 'timesheet', lazy: page(() => import('@/features/reports/timesheet-page')) },
      { path: 'invoices', lazy: page(() => import('@/features/invoices/invoices-page')) },
      { path: 'invoices/:id', lazy: page(() => import('@/features/invoices/invoice-detail-page')) },
      { path: 'knowledge', lazy: page(() => import('@/features/knowledge/knowledge-page')) },
      { path: 'knowledge/:id', lazy: page(() => import('@/features/knowledge/knowledge-doc-page')) },
      { path: 'copilot', lazy: page(() => import('@/features/copilot/copilot-page')) },
      { path: 'copilot/:conversationId', lazy: page(() => import('@/features/copilot/copilot-page')) },
      { path: 'settings', lazy: page(() => import('@/features/settings/settings-page')) },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]

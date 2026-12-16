import { FolderKanban, Plus } from 'lucide-react'
import { useState } from 'react'
import { Page, PageHeader } from '@/components/page'
import { Stagger, StaggerItem } from '@/components/motion'
import { Button, Card, EmptyState, Skeleton, Tabs } from '@/components/ui'
import { PROJECT_STATUS_META } from '@/lib/constants'
import { useUiStore } from '@/stores/ui'
import type { ProjectStatus } from '@/types'
import { useProjects } from './hooks'
import { ProjectCard } from './project-card'
import { LoadError } from '@/components/load-error'

type Filter = 'all' | ProjectStatus

export default function ProjectsPage() {
  const [filter, setFilter] = useState<Filter>('all')
  const projects = useProjects()
  const openCreate = useUiStore((s) => s.openCreate)
  const list = (projects.data ?? []).filter((p) => filter === 'all' || p.status === filter)
  const count = (s: ProjectStatus) => (projects.data ?? []).filter((p) => p.status === s).length

  return (
    <Page title="Projects">
      <PageHeader
        title="Projects"
        description="Budgets, progress and time — at a glance."
        actions={
          <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('project')}>
            New project
          </Button>
        }
      />
      <Tabs
        className="mb-4"
        label="Filter projects by status"
        value={filter}
        onChange={setFilter}
        items={[
          { value: 'all', label: 'All', count: projects.data?.length },
          ...(['active', 'planning', 'on_hold', 'completed'] as ProjectStatus[]).map((s) => ({ value: s, label: PROJECT_STATUS_META[s].label, count: count(s) })),
        ]}
      />
      {projects.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : projects.isError && !projects.data ? (
        <LoadError what="your projects" error={projects.error} onRetry={() => projects.refetch()} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FolderKanban />}
            title={filter === 'all' ? 'No projects yet' : 'Nothing here'}
            description="Projects group tasks and time for a client engagement."
            action={
              <Button variant="primary" leftIcon={<Plus />} onClick={() => openCreate('project')}>
                Create project
              </Button>
            }
          />
        </Card>
      ) : (
        <Stagger key={filter} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((p) => (
            <StaggerItem key={p.id}>
              <ProjectCard project={p} />
            </StaggerItem>
          ))}
        </Stagger>
      )}
    </Page>
  )
}

import { Search, X } from 'lucide-react'
import { Button, Input, Select } from '@/components/ui'
import { useProjects } from '@/features/projects/hooks'
import { useProspects } from '@/features/prospects/hooks'
import { PRIORITY_META } from '@/lib/constants'
import { TASK_PRIORITIES, type TaskFilters } from '@/types'

export interface TaskFilterState {
  q: string
  priority: string
  projectId: string
  prospectId: string
  due: string
}

export const EMPTY_FILTERS: TaskFilterState = { q: '', priority: '', projectId: '', prospectId: '', due: '' }

export function toApiFilters(f: TaskFilterState, q: string): TaskFilters {
  return {
    q: q || undefined,
    priority: (f.priority || undefined) as TaskFilters['priority'],
    projectId: f.projectId || undefined,
    prospectId: f.prospectId || undefined,
    due: (f.due || undefined) as TaskFilters['due'],
  }
}

export function TaskFiltersBar({ value, onChange }: { value: TaskFilterState; onChange: (patch: Partial<TaskFilterState>) => void }) {
  const projects = useProjects()
  const prospects = useProspects()
  const active = Object.entries(value).some(([, v]) => v)
  return (
    <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Filter tasks">
      <Input
        inputSize="sm"
        leftIcon={<Search />}
        value={value.q}
        onChange={(e) => onChange({ q: e.target.value })}
        placeholder="Search tasks…"
        aria-label="Search tasks"
        className="w-full sm:w-56"
      />
      <Select
        selectSize="sm"
        aria-label="Filter by priority"
        value={value.priority}
        onChange={(e) => onChange({ priority: e.target.value })}
        placeholder="Any priority"
        options={TASK_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_META[p].label }))}
        className="w-[calc(50%-0.25rem)] sm:w-36"
      />
      <Select
        selectSize="sm"
        aria-label="Filter by due date"
        value={value.due}
        onChange={(e) => onChange({ due: e.target.value })}
        placeholder="Any due date"
        options={[
          { value: 'today', label: 'Due today' },
          { value: 'overdue', label: 'Overdue' },
          { value: 'week', label: 'Due this week' },
          { value: 'none', label: 'No due date' },
        ]}
        className="w-[calc(50%-0.25rem)] sm:w-36"
      />
      <Select
        selectSize="sm"
        aria-label="Filter by project"
        value={value.projectId}
        onChange={(e) => onChange({ projectId: e.target.value })}
        placeholder="All projects"
        options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
        className="w-[calc(50%-0.25rem)] sm:w-40"
      />
      <Select
        selectSize="sm"
        aria-label="Filter by prospect"
        value={value.prospectId}
        onChange={(e) => onChange({ prospectId: e.target.value })}
        placeholder="All prospects"
        options={(prospects.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
        className="w-[calc(50%-0.25rem)] sm:w-40"
      />
      {active && (
        <Button variant="ghost" size="sm" leftIcon={<X />} onClick={() => onChange(EMPTY_FILTERS)}>
          Clear
        </Button>
      )}
    </div>
  )
}

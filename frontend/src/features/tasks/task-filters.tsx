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
  tag: string
  recurring: string
}

export const EMPTY_FILTERS: TaskFilterState = { q: '', priority: '', projectId: '', prospectId: '', due: '', tag: '', recurring: '' }

export function toApiFilters(f: TaskFilterState, q: string): TaskFilters {
  return {
    q: q || undefined,
    priority: (f.priority || undefined) as TaskFilters['priority'],
    projectId: f.projectId || undefined,
    prospectId: f.prospectId || undefined,
    due: (f.due || undefined) as TaskFilters['due'],
    tag: f.tag || undefined,
    recurring: f.recurring === 'true' ? true : f.recurring === 'false' ? false : undefined,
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
      <Select
        selectSize="sm"
        aria-label="Filter by schedule"
        value={value.recurring}
        onChange={(e) => onChange({ recurring: e.target.value })}
        placeholder="Any schedule"
        options={[
          { value: 'true', label: 'Repeating' },
          { value: 'false', label: 'One-off' },
        ]}
        className="w-[calc(50%-0.25rem)] sm:w-36"
      />
      {value.tag && (
        <span className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent-soft pl-2.5 pr-1 text-[13px] font-medium text-accent">
          #{value.tag}
          <button type="button" onClick={() => onChange({ tag: '' })} aria-label={`Remove tag filter ${value.tag}`} className="grid size-5 place-items-center rounded hover:bg-accent/15">
            <X className="size-3" />
          </button>
        </span>
      )}
      {active && (
        <Button variant="ghost" size="sm" leftIcon={<X />} onClick={() => onChange(EMPTY_FILTERS)}>
          Clear
        </Button>
      )}
    </div>
  )
}

import { useEffect } from 'react'

export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · FreelancePilot` : 'FreelancePilot'
  }, [title])
}

/** "Tasks · FreelancePilot" → "Tasks". */
export function pageNameFromTitle(title: string): string {
  return title.replace(/\s*·\s*FreelancePilot\s*$/, '').trim() || 'FreelancePilot'
}

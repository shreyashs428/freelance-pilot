import { screen } from '@testing-library/react'

/** Roles that must always carry an accessible name (WCAG 4.1.2 / 1.1.1). */
const NAMED_ROLES = ['button', 'link', 'textbox', 'combobox', 'checkbox', 'switch', 'radio', 'slider', 'spinbutton', 'searchbox', 'tab', 'menuitem', 'img', 'dialog', 'progressbar'] as const

export interface A11yIssue {
  role: string
  html: string
}

/**
 * A light, dependency-free accessibility audit over the whole document: every interactive or
 * graphic element must have an accessible name, and a page has exactly one level-1 heading.
 * It is not a replacement for axe, but it catches the most common regressions in CI.
 */
export function auditAccessibleNames(): A11yIssue[] {
  const issues: A11yIssue[] = []
  for (const role of NAMED_ROLES) {
    for (const el of screen.queryAllByRole(role, { name: '' })) {
      issues.push({ role, html: el.outerHTML.slice(0, 160) })
    }
  }
  return issues
}

export function auditHeadings(): string[] {
  const h1 = screen.queryAllByRole('heading', { level: 1 })
  return h1.length === 1 ? [] : [`expected exactly one <h1>, found ${h1.length}: ${h1.map((h) => h.textContent).join(' | ')}`]
}

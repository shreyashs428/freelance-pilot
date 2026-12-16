import { describe, expect, it } from 'vitest'
import { passwordStrength } from './password'

describe('passwordStrength', () => {
  it('flags short passwords', () => {
    expect(passwordStrength('abc')).toMatchObject({ score: 0, label: 'Too short' })
  })

  it('rewards length and variety', () => {
    expect(passwordStrength('lowercaseonly').score).toBeLessThan(passwordStrength('Tr0ub4dour&3-horse').score)
    expect(passwordStrength('Tr0ub4dour&3-horse').label).toBe('Strong')
  })

  it('penalises common words, personal context and sequences', () => {
    const r = passwordStrength('Password1234!', [])
    expect(r.hints).toContain('Avoid common words and your name or email')
    expect(r.hints).toContain('Avoid repeated or sequential characters')
    expect(passwordStrength('AlexRivera#2026', ['alex']).hints).toContain('Avoid common words and your name or email')
  })
})

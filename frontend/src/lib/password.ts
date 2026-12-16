export const DEMO_EMAIL = 'demo@freelancepilot.app'

export type PasswordStrength = { score: 0 | 1 | 2 | 3 | 4; label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong'; hints: string[] }

const COMMON = ['password', '12345678', 'qwerty', 'letmein', 'freelance', 'welcome', 'iloveyou', 'admin']

/**
 * A rough, dependency-free strength meter. It only guides the user; the server enforces the real
 * rule (8–128 characters). Length matters most, then variety, minus obvious patterns.
 */
export function passwordStrength(password: string, context: string[] = []): PasswordStrength {
  if (password.length < 8) return { score: 0, label: 'Too short', hints: ['Use at least 8 characters'] }
  const hints: string[] = []
  let points = password.length >= 16 ? 3 : password.length >= 12 ? 2 : 1
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length
  points += classes >= 3 ? 2 : classes === 2 ? 1 : 0
  if (classes < 3) hints.push('Mix letters, numbers and symbols')
  if (password.length < 12) hints.push('Longer is stronger: try 12+ characters')
  const lower = password.toLowerCase()
  const words = [...COMMON, ...context.map((c) => c.toLowerCase()).filter((c) => c.length >= 3)]
  if (words.some((w) => lower.includes(w))) {
    points -= 2
    hints.push('Avoid common words and your name or email')
  }
  if (/(.)\1{3,}/.test(password) || /(0123|1234|2345|3456|4567|5678|6789|abcd)/i.test(password)) {
    points -= 1
    hints.push('Avoid repeated or sequential characters')
  }
  const score = Math.max(1, Math.min(4, points - 1)) as 1 | 2 | 3 | 4
  const label = (['Weak', 'Weak', 'Fair', 'Good', 'Strong'] as const)[score]
  return { score, label, hints }
}

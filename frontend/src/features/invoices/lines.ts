import { lineAmount } from './invoice-math'

export interface LineDraft {
  key: string
  id?: string
  description: string
  quantity: string
  unitPrice: string
  source: 'time' | 'manual'
  minutes: number | null
}

let lineSeq = 0
export const newLine = (partial: Partial<LineDraft> = {}): LineDraft => ({ key: `l${++lineSeq}`, description: '', quantity: '1', unitPrice: '', source: 'manual', minutes: null, ...partial })

export const draftAmount = (l: LineDraft) => lineAmount(Number(l.quantity) || 0, Number(l.unitPrice) || 0)

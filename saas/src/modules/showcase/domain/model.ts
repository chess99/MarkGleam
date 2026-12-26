import type { Owned } from '../../../domain/model.ts'

export type ShowcaseState = {
  showcaseSettings?: { submissionPrice: number }
  submissions: (Owned & {
    orderId: string
    title: string
    body: string
    url: string
    cover?: string
    reviewNote?: string
    reviewVersion: number
    status: "unpaid" | "pending" | "approved" | "rejected" | "correction" | "withdrawn"
  })[]
  ownSubmissions?: ShowcaseState["submissions"]
}

export type Submission = ShowcaseState['submissions'][number]
export type ShowcaseItem = Pick<Submission, 'id' | 'title' | 'url' | 'body' | 'cover' | 'createdAt'>
export type ShowcasePage = { total: number; items: ShowcaseItem[] }

export function submissionFee(s: ShowcaseState) {
  return s.showcaseSettings?.submissionPrice ?? 500
}

export function initialShowcase(): ShowcaseState {
  return { submissions: [] }
}

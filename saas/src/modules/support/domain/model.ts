import type { Owned } from '../../../domain/model.ts'

export type SupportState = {
  tickets: (Owned & {
    subject: string
    hasEarlier?: boolean
    status: "open" | "replied" | "closed"
    messages: { userId: string; body: string; createdAt: number }[]
  })[]
}

export type Ticket = SupportState['tickets'][number]

export function initialSupport(): SupportState {
  return { tickets: [] }
}

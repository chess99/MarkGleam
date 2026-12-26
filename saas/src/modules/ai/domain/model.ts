import type { Owned } from '../../../domain/model.ts'

export type Task = Owned & {
  kind: "image" | "text" | "music" | "video"
  style: string
  prompt: string
  cost: number
  status: "pending" | "succeeded" | "failed"
  holds: { batchId: string; amount: number }[]
  finishedAt?: number
  error?: string
  output?: string
  chatModel?: string
  dispatchedAt?: number
  conversationId?: string
  provider?: string
  predictionId?: string
  progress?: string
  nextPollAt?: number
  pollingAt?: number
}

export type ConversationSummary = {
  id: string; title: string; turnCount: number; createdAt: number; updatedAt: number
}

export type AiState = {
  conversationSummaries?: { userId: string; items: ConversationSummary[] }
  tasks: Task[]
}

export function initialAi(): AiState {
  return { tasks: [] }
}

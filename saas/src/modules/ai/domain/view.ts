import { conversations, costs } from './generation.ts'
import { render } from './render.ts'
import type { ConversationSummary, AiState } from './model.ts'
import type { FirstPage } from '../../../domain/query.ts'
import { mine } from '../../../domain/model.ts'

export function creatorView(s: AiState, uid: string, page: FirstPage) {
  const tasks = mine(s.tasks, uid)
  const chats: (ConversationSummary & { turns?: ReturnType<typeof render>[] })[] =
    s.conversationSummaries?.userId === uid ? s.conversationSummaries.items : conversations(tasks)
  return {
    costs,
    tasks: page('tasks',tasks.filter(t => !t.conversationId)).map(render),
    conversations: page('conversations',chats),
  }
}

import type { Extension } from '../../platform/db/migrations.ts'

export default {
  module: 'ai', version: 1, name: 'AI 创作',
  invalidReferences: [
    'SELECT 1 FROM task_holds h JOIN tasks t ON h.task_id=t.id JOIN credit_batches b ON h.batch_id=b.id WHERE t.workspace_id<>b.workspace_id',
    'SELECT 1 FROM tasks t WHERE cost<>(SELECT COALESCE(SUM(amount),0) FROM task_holds h WHERE h.task_id=t.id)',
  ],
} satisfies Extension

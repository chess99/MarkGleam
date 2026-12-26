import type { Extension } from '../../platform/db/migrations.ts'

export default {
  module: 'showcase', version: 1, name: '案例投稿',
  invalidReferences: [
    'SELECT 1 FROM submissions s JOIN orders o ON s.order_id=o.id WHERE s.workspace_id<>o.workspace_id',
  ],
} satisfies Extension

import type { Extension } from '../../platform/db/migrations.ts'

export default {
  module: 'agents', version: 1, name: '机器访问与审批',
  invalidReferences: [
    'SELECT 1 FROM agent_tokens t JOIN service_accounts p ON p.id=t.service_account_id WHERE t.user_id<>p.sponsor_id OR t.credential_version IS NULL',
    'SELECT 1 FROM approvals a JOIN agent_tokens t ON a.agent_id=t.id WHERE a.user_id<>t.user_id OR a.workspace_id<>t.workspace_id',
  ],
} satisfies Extension

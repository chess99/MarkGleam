import type { D1Database } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import type { Reader } from './runtime.ts'

export type MigrationSpec = {
  id: string
  name: string
  check: { table: string; column: string }
  sql: string[]
} & ( // 可逆步骤必须附带按执行顺序排列的回退语句。现有历史回填只支持从备份恢复。
  { reversible: false } | { reversible: true; down: string[] }
)

export const migrations: MigrationSpec[] = [
  {
    id: '0001_workspaces_version', name: '初始化工作区版本', reversible: false,
    check: { table: 'workspaces', column: 'version' },
    sql: ['ALTER TABLE workspaces ADD COLUMN version INTEGER NOT NULL DEFAULT 0'],
  },
  {
    id: '0002_roles_updated_at', name: '按创建时间回填角色更新时间', reversible: false,
    check: { table: 'roles', column: 'updated_at' },
    sql: ['ALTER TABLE roles ADD COLUMN updated_at BIGINT', 'UPDATE roles SET updated_at=created_at'],
  },
  // @module agents
  {
    id: '0003_approvals_user_id', name: '按令牌回填审批所属用户', reversible: false,
    check: { table: 'approvals', column: 'user_id' },
    sql: [
      'ALTER TABLE approvals ADD COLUMN user_id TEXT REFERENCES users(id)',
      'UPDATE approvals SET user_id=(SELECT user_id FROM agent_tokens WHERE id=approvals.agent_id)',
    ],
  },
  // @end
  // @module billing
  {
    id: '0004_redeem_campaign', name: '兑换活动', reversible: false,
    check: { table: 'redeem_codes', column: 'campaign_id' },
    sql: ['ALTER TABLE redeem_codes ADD COLUMN campaign_id TEXT REFERENCES redeem_campaigns(id)'],
  },
  {
    id: '0005_stripe_refund', name: 'Stripe 全额退款凭据', reversible: false,
    check: { table: 'orders', column: 'stripe_refund_json' },
    sql: ['ALTER TABLE orders ADD COLUMN stripe_refund_json TEXT'],
  },
  { // 启动时先按当前方言创建新表；登记版本，以区分升级前的备份和损坏的新备份。
    id: '0006_trial_invitations', name: '账户试用邀请', reversible: false,
    check: { table: 'trial_invitations', column: 'issued_by' }, sql: [],
  },
  // @end
  // @module ai
  {
    id: '0007_ai_progress', name: '异步生成恢复进度', reversible: false,
    check: { table: 'tasks', column: 'progress' },
    sql: ['ALTER TABLE tasks ADD COLUMN next_poll_at BIGINT',
      'ALTER TABLE tasks ADD COLUMN progress TEXT',
      "UPDATE tasks SET progress='legacy_inflight' WHERE status='pending' AND prediction_id IS NOT NULL AND polling_at IS NOT NULL"],
  },
  // @end
  // @module showcase
  {
    id: '0009a_submission_cover', name: '投稿内置封面', reversible: false,
    check: { table: 'submissions', column: 'cover' },
    sql: ['ALTER TABLE submissions ADD COLUMN cover TEXT'],
  },
  {
    id: '0009b_submission_review_note', name: '投稿修改意见', reversible: false,
    check: { table: 'submissions', column: 'review_note' },
    sql: ['ALTER TABLE submissions ADD COLUMN review_note TEXT'],
  },
  {
    id: '0009c_submission_review_version', name: '投稿审核版本', reversible: false,
    check: { table: 'submissions', column: 'review_version' },
    sql: ['ALTER TABLE submissions ADD COLUMN review_version INTEGER'],
  },
  // @end
  // @module content
  { id: '0010a_editorial', name: '文章修订和图片', reversible: false, check: {table:'post_revisions',column:'seq'}, sql:[] },
  // @end
  // @module support
  { id: '0010b_ticket_files', name: '私密工单附件', reversible: false, check: {table:'ticket_files',column:'digest'}, sql:[] },
  // @end
  {id:'0020_signup_origins', name:'注册来源分类',reversible:false,
    check:{table:'signup_origins',column:'referrer'},sql:[]},
  // @module ai
  { id: '0030_chat_stream', name: '对话模型与流式检查点', reversible: false,
    check: { table: 'tasks', column: 'chat_draft' },
    sql: ['ALTER TABLE tasks ADD COLUMN chat_model TEXT', 'ALTER TABLE tasks ADD COLUMN chat_draft TEXT'] },
  // @end
  {id:'0032a_utm_term', name:'归因关键词类别',reversible:false,check:{table:'signup_origins',column:'term'},
    sql:["ALTER TABLE signup_origins ADD COLUMN term TEXT NOT NULL DEFAULT 'unknown'"]},
  {id:'0032b_utm_content', name:'归因素材类别',reversible:false,check:{table:'signup_origins',column:'content'},
    sql:["ALTER TABLE signup_origins ADD COLUMN content TEXT NOT NULL DEFAULT 'unknown'"]},
  // @module agents
  {id:'0034a_service_principal',name:'独立服务主体与凭据使用信息',reversible:false,
    check:{table:'agent_tokens',column:'service_account_id'},sql:[
      'ALTER TABLE agent_tokens ADD COLUMN service_account_id TEXT REFERENCES service_accounts(id)',
      'ALTER TABLE agent_tokens ADD COLUMN key_prefix TEXT','ALTER TABLE agent_tokens ADD COLUMN last_used_at BIGINT']},
  // @end
  {id:'0034b_audit_outcome',name:'操作结果、对象与耗时',reversible:false,
    check:{table:'audit_logs',column:'target_id'},sql:['ALTER TABLE audit_logs ADD COLUMN target_id TEXT',
      'ALTER TABLE audit_logs ADD COLUMN status TEXT','ALTER TABLE audit_logs ADD COLUMN duration_ms INTEGER']},
  // @module agents
  {id:'0040_service_credentials',name:'服务账户凭据版本',reversible:false,
    check:{table:'agent_tokens',column:'credential_version'},sql:['ALTER TABLE agent_tokens ADD COLUMN credential_version INTEGER']},
  // @end
  {id:'0050_timeline_context',name:'业务时间线事件类型与本地对象编号',reversible:false,
    check:{table:'timeline_events',column:'context_json'},sql:['ALTER TABLE timeline_events ADD COLUMN context_json TEXT']},
  // @module billing
  { id:'0060_subscription_binding', name:'渠道订阅绑定',reversible:false,
    check:{table:'subscriptions',column:'provider_binding_json'},sql:['ALTER TABLE subscriptions ADD COLUMN provider_binding_json TEXT'] },
  { id:'0061_promotions',name:'订单促销规则',reversible:false,check:{table:'promotions',column:'basis_points'},sql:[] },
  { id:'0062_order_promotion',name:'订单优惠快照',reversible:false,check:{table:'orders',column:'promotion_json'},sql:['ALTER TABLE orders ADD COLUMN promotion_json TEXT'] },
  {id:'0070_code_pause', name:'单码停用', reversible:false, check:{table:'redeem_codes',column:'disabled_at'},
    sql:['ALTER TABLE redeem_codes ADD COLUMN disabled_at BIGINT']},
  {id:'0071_claim_expiry', name:'兑换积分单独到期', reversible:false, check:{table:'redeem_codes',column:'credit_days'},
    sql:['ALTER TABLE redeem_codes ADD COLUMN credit_days INTEGER']},
  {id:'0072_claim_rights', name:'单笔兑换权益凭据', reversible:false, check:{table:'redeem_claims',column:'rights_json'},
    sql:['ALTER TABLE redeem_claims ADD COLUMN rights_json TEXT']},
  {id:'0073_member_segments', name:'会员时段起点', reversible:false, check:{table:'memberships',column:'starts_at'},
    sql:['ALTER TABLE memberships ADD COLUMN starts_at BIGINT']},
  // @end
  {
    id: '0080_identity', name: '独立认证账户与可撤销会话', reversible: false,
    check: { table: 'identity_accounts', column: 'provider_id' }, sql: [],
  },
  {
    id: '0081_identity_controls', name: '邀请与短期登录凭据', reversible: false,
    check: { table: 'identity_challenges', column: 'nonce_hash' }, sql: [],
  },
  {
    id: '0082_invitation_uses', name: '邀请码名额与暂停', reversible: false,
    check: { table: 'identity_invitations', column: 'used_count' },
    sql: [
      'ALTER TABLE identity_invitations ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 1 CHECK(max_uses BETWEEN 1 AND 100)',
      'ALTER TABLE identity_invitations ADD COLUMN used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count BETWEEN 0 AND max_uses)',
      'ALTER TABLE identity_invitations ADD COLUMN disabled_at BIGINT',
      'UPDATE identity_invitations SET used_count=1 WHERE used_at IS NOT NULL',
    ],
  },
  { id:'0090_avatar', name:'账户头像', reversible:false,check:{table:'users',column:'avatar_id'},
    sql:['ALTER TABLE users ADD COLUMN avatar_id TEXT','ALTER TABLE users ADD COLUMN avatar_size INTEGER','ALTER TABLE users ADD COLUMN avatar_digest TEXT'] },
  { id:'0100_post_categories',name:'文章分类目录',reversible:false,check:{table:'post_categories',column:'name'},sql:[] }, // @only content
]

export const recordMigrationSQL = 'INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING'
export const recordMigrationPG = recordMigrationSQL.replace('?, ?, ?', '$1, $2, $3')
export const migrationValues = ({ id, name }: MigrationSpec) => [id, name, Date.now()] as const

export async function migrateD1(db: D1Database) {
  const records = []
  for (const migration of migrations) {
    const { table, column } = migration.check
    const exists = () => db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').bind(table, column).first()
    const record = db.prepare(recordMigrationSQL).bind(...migrationValues(migration))
    if (!await exists()) {
      // 补列与回填在同一批提交。并发启动时只在另一方确实已补列后继续。
      try {
        await db.batch([...migration.sql.map(stmt => db.prepare(stmt)), record])
        continue
      } catch (error) { if (!await exists()) throw error }
    }
    records.push(record)
  }
  if (records.length) await db.batch(records)
}

export async function inspectMigrations(rows: Reader, pg: boolean) {
  const ledger = await rows(pg
    ? sql`SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='schema_migrations'`
    : sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='schema_migrations'`)
  const legacyMissingTable = !ledger.length
  const history = legacyMissingTable ? [] : await rows(sql`SELECT id, name, applied_at FROM schema_migrations ORDER BY id`)
  const applied = history.map(row => ({ id: String(row.id), name: String(row.name), appliedAt: Number(row.applied_at) }))
  const pending = []
  for (const { id, name, reversible, check: { table, column }, sql: statements } of migrations) {
    const exists = (await rows(pg
      ? sql`SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=${table} AND column_name=${column}`
      : sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name=${column}`)).length > 0
    // 已有列但缺少记录时只登记，绝不重做回填。记录存在但列缺失时仍需修复。
    if (!exists || !applied.some(row => row.id === id))
      pending.push({ id, name, reversible, statements: exists ? [] : [...statements] })
  }
  return { applied, pending, known: migrations.length, legacyMissingTable }
}

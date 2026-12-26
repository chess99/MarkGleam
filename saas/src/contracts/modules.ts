import { projectModules } from './project.ts'

// 表使用 SQL 名称。operations 只包含领域注册表中的操作，独立 HTTP 动作另列。
export const core = {
  tables: [
    'tenon_meta', 'schema_migrations', 'tenon_limits', 'app_config', 'credentials', 'users', 'signup_origins', 'workspaces', 'workspace_members',
    'identity_invitations', 'identity_challenges', 'identity_sessions', 'identity_accounts', 'identity_verifications', 'verification_codes', 'roles', 'user_roles', 'idempotency_receipts', 'audit_logs',
    'outbox_deliveries', 'timeline_events', 'inbox_messages',
  ],
  operations: [
    'system.signup', 'workspace.read', 'admin.read', 'site.health', 'notification.read', 'my.notifications', 'my.timeline',
    'admin.accounts', 'admin.roles', 'admin.activity', 'admin.users', 'admin.timeline', 'audit.list', 'delivery.list',
  ],
}

export type ModuleSpec = {
  deps: string[]
  tables: string[]
  operations: string[]
  platformActions?: string[]
  routes: string[]
  settlement?: { plans?: string[]; recorded?: 'commission' }
}

export const modules: Record<string, ModuleSpec> = {
  ai: {
    deps: ['billing'],
    tables: ['tasks', 'task_holds'],
    operations: [
      'ai.create', 'ai.deleteWork', 'ai.chat', 'ai.deleteChat', 'ai.finish', 'system.finish', 'ai.tasks',
      'my.tasks', 'my.conversations', 'my.conversation',
    ],
    routes: ['/create', '/chat', '/studio'],
  },
  billing: {
    deps: [],
    tables: [
      'promotions', 'plans', 'memberships', 'subscriptions', 'orders', 'credit_batches', 'credit_ledger', 'credit_balances',
      'trial_invitations',
    ],
    operations: [
      'billing.checkout', 'billing.order', 'billing.pay', 'billing.cancel', 'billing.renew', 'billing.refund',
      'billing.promoQuote', 'billing.promoCreate', 'billing.promoState', 'billing.promotions', 'system.pay', 'system.refund', 'billing.plan', 'billing.settings', 'billing.gift', 'billing.plans',
      'billing.subscriptions', 'billing.creditLedger', 'billing.signupCohorts', 'billing.periodReport', 'billing.orders', 'billing.payments', 'billing.refunds', 'my.orders', 'my.ledger',
      'trial.invite', 'trial.accept', 'trial.revoke', 'my.rights', 'billing.rights',
      'credits.grant','credits.deduct',
    ],
    routes: ['/settings/billing', '/settings/payments', '/settings/credits', '/pricing'],
  },
  redeem: {
    deps: ['billing'],
    tables: ['redeem_campaigns', 'redeem_codes', 'redeem_claims', 'redeem_campaign_claims'],
    operations: [
      'credits.redeem', 'redeem.create', 'redeem.list', 'redeem.campaigns', 'redeem.campaignClaims',
      'redeem.campaignState', 'redeem.codeState', 'redeem.codeClaims', 'redeem.revoke',
    ],
    routes: ['/settings/redeem'],
  },
  content: {
    deps: [],
    tables: ['posts','post_works','post_revisions','post_images','post_categories'],
    operations: ['post.list', 'post.get', 'post.publish', 'post.remove'],
    // /blog 同时管辖文章详情 /blog/<slug>。
    routes: ['/cases', '/blog'],
  },
  showcase: {
    settlement: { plans: ['submission'] },
    deps: ['billing'],
    tables: ['submissions'],
    operations: ['submission.settings', 'submission.create', 'submission.mine', 'submission.resubmit', 'submission.withdraw', 'submission.unpublish', 'submission.review', 'submission.list', 'my.submissions'],
    routes: ['/showcase'],
  },
  affiliate: {
    settlement: { recorded:'commission' },
    deps: ['billing'],
    tables: ['referrals', 'withdrawals', 'affiliate_partners', 'affiliate_channels', 'affiliate_sources', 'affiliate_payments', 'affiliate_allocations'],
    operations: ['affiliate.apply', 'affiliate.review', 'affiliate.channel', 'affiliate.channelState', 'affiliate.portal', 'affiliate.applications', 'affiliate.payoutExport', 'affiliate.lines', 'affiliate.myLines', 'affiliate.configure', 'affiliate.withdraw', 'affiliate.decide', 'affiliate.withdrawals', 'my.withdrawals'],
    routes: ['/settings/affiliates'],
  },
  support: {
    deps: [],
    tables: ['tickets', 'ticket_messages','ticket_files'],
    operations: ['ticket.open', 'ticket.reply', 'ticket.close', 'ticket.respond', 'ticket.resolve', 'ticket.reopen', 'ticket.reopenAny', 'ticket.list', 'my.tickets'],
    routes: ['/settings/tickets'],
  },
  agents: {
    deps: [],
    tables: ['service_accounts', 'agent_tokens', 'approvals'],
    operations: ['my.agents', 'agent.list', 'approval.list'],
    platformActions: ['agent.create', 'agent.revoke', 'serviceAccount.create', 'serviceAccount.rotate', 'approval.decide'],
    routes: ['/settings/api-keys', '/api-explorer'],
  },
}
export const allModules = Object.keys(modules)
export const catalog: Record<string, ModuleSpec> = { ...modules }
for (const [key, spec] of Object.entries(projectModules)) {
  if (key in catalog) throw Error('项目模块与内置模块重名 ' + key)
  catalog[key] = spec
}
export const operationOwners = new Map(Object.entries(catalog).flatMap(([key, spec]) =>
  [...spec.operations, ...spec.platformActions ?? []].map(name => [name, key] as const)))
export const tableOwners: ReadonlyMap<string, string> = new Map(Object.entries(catalog)
  .flatMap(([key, spec]) => spec.tables.map(table => [table, key])))

// 按订单快照识别履约所需的业务，停用入口后仍可结算旧订单。
export function settlementOwners(order: { planId:string; commission?:unknown }) {
  return Object.entries(catalog).flatMap(([key, {settlement}]) =>
    settlement?.plans?.includes(order.planId) || (settlement?.recorded && order[settlement.recorded]) ? [key] : [])
}

export function validateModules(names: readonly string[]) {
  if (!Array.isArray(names) || names.some(key => !allModules.includes(key)) || new Set(names).size !== names.length)
    throw new Error('请选择有效且不重复的模块 ' + allModules.join(', '))
  for (const dep of allModules) {
    if (names.includes(dep)) continue
    const required = names.filter(key => modules[key].deps.includes(dep))
    if (required.length) throw new Error(required.join('、') + ' 依赖 ' + dep + '，请启用 ' + dep + ' 或停用相关功能')
  }
}

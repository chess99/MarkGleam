// 表使用 SQL 名称。operations 只包含领域注册表中的操作，独立 HTTP 动作另列。
// files 仅登记模块独占文件。共享入口和混合页面留给装配阶段处理。
export const core = {
  tables: [
    'tenon_meta', 'schema_migrations', 'tenon_limits', 'app_config', 'credentials', 'users', 'signup_origins', 'workspaces', 'workspace_members',
    'identity_invitations', 'identity_challenges', 'identity_users', 'identity_sessions', 'identity_accounts', 'identity_verifications', 'verification_codes', 'roles', 'user_roles', 'idempotency_receipts', 'audit_logs',
    'outbox_deliveries', 'timeline_events', 'inbox_messages',
  ],
  operations: [
    'system.signup', 'workspace.read', 'admin.read', 'site.health', 'notification.read', 'my.notifications', 'my.timeline',
    'admin.accounts', 'admin.roles', 'admin.activity', 'admin.users', 'admin.timeline', 'audit.list', 'delivery.list',
  ],
}

type ModuleSpec = {
  deps: string[]
  tables: string[]
  operations: string[]
  platformActions?: string[]
  routes: string[]
  files: string[]
  npmDeps: string[]
}

export const modules: Record<string, ModuleSpec> = {
  ai: {
    deps: ['billing'],
    tables: ['tasks', 'task_holds'],
    operations: [
      'ai.create', 'ai.deleteWork', 'ai.chat', 'ai.deleteChat', 'ai.finish', 'system.finish', 'ai.tasks',
      'my.tasks', 'my.conversations', 'my.conversation',
    ],
    routes: ['/', '/create', '/chat', '/studio'],
    files: [
      'src/domain/ai.test.ts', 'src/platform/ai.test.ts', 'src/providers/models.test.ts', 'tests/ai.spec.ts',
      'src/domain/generation.ts', 'src/domain/render.ts', 'src/providers/models.ts', 'src/providers/queue.ts',
      'src/ui/RichAnswer.tsx', 'src/ui/StreamTurn.tsx', 'src/platform/chat-stream.ts', 'src/providers/chat-stream.ts', 'src/platform/chat-stream.test.ts',
      'src/ui/Creator.tsx', 'src/ui/Chat.tsx', 'src/providers/storage.ts',
    ],
    npmDeps: ['remark-gfm','highlight.js'],
  },
  billing: {
    deps: [],
    tables: [
      'promotions', 'plans', 'memberships', 'subscriptions', 'orders', 'credit_batches', 'credit_ledger',
      'trial_invitations', 'redeem_campaigns', 'redeem_codes', 'redeem_claims', 'redeem_campaign_claims',
    ],
    operations: [
      'billing.checkout', 'billing.order', 'billing.pay', 'billing.cancel', 'billing.renew', 'billing.refund',
      'billing.promoQuote', 'billing.promoCreate', 'billing.promoState', 'billing.promotions', 'system.pay', 'system.refund', 'billing.plan', 'billing.settings', 'billing.gift', 'billing.plans',
      'billing.subscriptions', 'billing.creditLedger', 'billing.signupCohorts', 'billing.periodReport', 'billing.orders', 'billing.payments', 'billing.refunds', 'my.orders', 'my.ledger',
      'trial.invite', 'trial.accept', 'trial.revoke', 'my.rights', 'billing.rights',
      'credits.grant','credits.deduct', 'credits.redeem', 'redeem.create', 'redeem.list', 'redeem.campaigns', 'redeem.campaignClaims', 'redeem.campaignState', 'redeem.codeState', 'redeem.codeClaims', 'redeem.revoke',
    ],
    routes: ['/billing', '/pricing'],
    files: [
      'src/ui/BusinessInsights.tsx', 'src/platform/db/business-insights.ts', 'src/platform/business-insights.test.ts', 'tests/business-insights.spec.ts', 'src/ui/PeriodReport.tsx', 'src/platform/db/period-report.ts', 'src/domain/billing.test.ts', 'src/platform/billing.test.ts', 'src/platform/stripe-refunds.test.ts', 'src/platform/merchant-refunds.test.ts', 'src/platform/concurrency.test.ts',
      'src/providers/payments.test.ts', 'src/providers/domestic.test.ts', 'tests/billing.spec.ts', 'tests/stripe-refund.spec.ts',
      'src/domain/trial.ts', 'src/ui/Rights.tsx', 'src/platform/trial.test.ts', 'tests/rights.spec.ts',
      'src/domain/promotions.ts', 'src/domain/catalog.ts', 'src/ui/AdminCommerce.tsx', 'src/ui/StripeRefund.tsx', 'src/domain/commerce.ts', 'src/domain/credits.ts', 'src/domain/subscription.ts',
      'src/domain/fulfillment.ts', 'src/domain/fulfillment.modules.ts', 'src/ui/Billing.tsx',
      'src/ui/PromoBuyer.tsx', 'src/ui/Promotions.tsx', 'src/ui/Pricing.tsx', 'src/routes/pricing.tsx',
      'src/providers/creem-amounts.ts', 'src/providers/creem-subscriptions.ts', 'src/providers/merchant-refund.ts', 'src/providers/checkout-status.ts', 'src/providers/fixtures.ts', 'src/providers/payments.ts', 'src/providers/stripe-refunds.ts', 'src/providers/paypal.ts', 'src/providers/subscriptions.ts',
      'src/providers/domestic.ts', 'src/providers/domestic-client.ts', 'src/providers/domestic-refunds.ts', 'src/providers/qr.ts',
    ],
    npmDeps: [],
  },
  content: {
    deps: [],
    tables: ['posts','post_works','post_revisions','post_images','post_categories'],
    operations: ['post.list', 'post.get', 'post.publish', 'post.remove'],
    // /blog 同时管辖文章详情 /blog/<slug>。
    routes: ['/cases', '/blog'],
    files: [
      'src/domain/content.test.ts', 'src/platform/content.test.ts', 'tests/content.spec.ts',
      'src/platform/editorial.ts','src/platform/post-categories.ts','src/ui/CategoryCatalog.tsx', 'src/platform/editorial.test.ts', 'src/ui/EditorialDesk.tsx', 'src/ui/Journal.tsx', 'src/domain/posts.ts',
      'src/routes/blog.index.tsx', 'src/routes/blog.$slug.tsx', 'src/routes/cases.tsx',
    ],
    npmDeps: ['mdast-util-from-markdown'],
  },
  showcase: {
    deps: ['billing'],
    tables: ['submissions'],
    operations: ['submission.create', 'submission.mine', 'submission.resubmit', 'submission.withdraw', 'submission.unpublish', 'submission.review', 'submission.list', 'my.submissions'],
    routes: ['/showcase'],
    files: [
      'src/domain/showcase.test.ts', 'src/platform/showcase.test.ts', 'tests/showcase.spec.ts',
      'src/domain/showcase.ts', 'src/ui/Showcase.tsx', 'src/routes/showcase.tsx',
    ],
    npmDeps: [],
  },
  affiliate: {
    deps: ['billing'],
    tables: ['referrals', 'withdrawals', 'affiliate_partners', 'affiliate_channels', 'affiliate_sources', 'affiliate_payments', 'affiliate_allocations'],
    operations: ['affiliate.apply', 'affiliate.review', 'affiliate.channel', 'affiliate.channelState', 'affiliate.portal', 'affiliate.applications', 'affiliate.payoutExport', 'affiliate.lines', 'affiliate.myLines', 'affiliate.configure', 'affiliate.withdraw', 'affiliate.decide', 'affiliate.withdrawals', 'my.withdrawals'],
    routes: ['/rewards'],
    files: [
      'tests/affiliate.spec.ts', 'src/ui/PartnerOps.tsx', 'src/platform/db/affiliate-lines.ts', 'src/domain/affiliate.test.ts', 'src/platform/affiliate.test.ts',
      'src/domain/affiliate.ts', 'src/ui/Rewards.tsx',
    ],
    npmDeps: [],
  },
  support: {
    deps: [],
    tables: ['tickets', 'ticket_messages','ticket_files'],
    operations: ['ticket.open', 'ticket.reply', 'ticket.close', 'ticket.respond', 'ticket.resolve', 'ticket.reopen', 'ticket.reopenAny', 'ticket.list', 'my.tickets'],
    routes: ['/support'],
    files: [
      'src/domain/support.test.ts', 'src/platform/support.test.ts', 'tests/support.spec.ts',
      'src/platform/ticket-files.ts', 'src/ui/TicketFiles.tsx', 'src/ui/Support.tsx', 'src/domain/support.ts',
    ],
    npmDeps: [],
  },
  agents: {
    deps: [],
    tables: ['service_accounts', 'agent_tokens', 'approvals'],
    operations: ['my.agents', 'agent.list', 'approval.list'],
    platformActions: ['agent.create', 'agent.revoke', 'serviceAccount.create', 'serviceAccount.rotate', 'approval.decide'],
    routes: ['/keys', '/api-explorer'],
    files: [
      'src/platform/agents.test.ts', 'src/platform/mcp-guide.mjs', 'src/platform/mcp-server.mjs', 'cli/mcp-stdio.mjs', 'cli/site-ops.mjs', 'src/contracts/mcp-client.mjs', 'tests/mcp-transports.mjs', 'tests/agents.spec.ts',
      'src/ui/ApiExplorer.tsx', 'src/ui/Keys.tsx',
    ],
    npmDeps: ['@modelcontextprotocol/server', '@modelcontextprotocol/client'],
  },
}

export const allModules = Object.keys(modules)
export const tableOwners: ReadonlyMap<string, string> = new Map(allModules.flatMap(key => modules[key].tables.map(table => [table, key])))

export function validateModules(names: readonly string[]) {
  if (!Array.isArray(names) || names.some(key => !allModules.includes(key)) || new Set(names).size !== names.length)
    throw new Error('请选择有效且不重复的模块 ' + allModules.join(', '))
  for (const dep of allModules) {
    if (names.includes(dep)) continue
    const required = names.filter(key => modules[key].deps.includes(dep))
    if (required.length) throw new Error(required.join('、') + ' 依赖 ' + dep + '，请同时移除 ' + required.join('、'))
  }
}

export function selectModules(base: readonly string[], include: readonly string[] = [], exclude: readonly string[] = []) {
  for (const key of [...include, ...exclude]) {
    if (!allModules.includes(key)) throw new Error('未知模块 ' + key)
    if (include.includes(key) && exclude.includes(key)) throw new Error('不能同时添加和排除 ' + key)
  }
  const selected = new Set(base)
  function add(key: string) {
    if (selected.has(key)) return
    for (const dep of modules[key].deps) add(dep)
    selected.add(key)
  }
  include.forEach(add)
  exclude.forEach(key => selected.delete(key))
  const result = [...selected]
  validateModules(result)
  return result
}

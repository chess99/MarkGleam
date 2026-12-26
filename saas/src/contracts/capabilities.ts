import type { ModuleSpec } from './modules.ts'
import { projectModules } from './project.ts'

type Localized = [zh:string, en:string]
type PublicPage = { path:string; title:Localized; description:Localized }
type Delegation = { operation:string; section:string; label:Localized }
export type ProjectModule = ModuleSpec & {
  version: number
  publicPages?: PublicPage[]
  delegations?: Delegation[]
  lists?: string[]
}

const builtins: Delegation[] = [
  { operation:'site.health', section:'overview', label:['查看站点健康状态', 'View site health'] },
  { operation:'admin.users', section:'users', label:['查看脱敏用户资料', 'View masked users'] },
  { operation:'admin.timeline', section:'timeline', label:['查看用户时间线', 'View user history'] },
  { operation:'ai.tasks', section:'tasks', label:['查询生成任务', 'View generation tasks'] },
  { operation:'billing.signupCohorts', section:'cohorts', label:['查看注册同期群（仅网页）', 'Read signup cohorts (web only)'] },
  { operation:'billing.periodReport', section:'period', label:['查看入账期间对比', 'Read financial period comparisons'] },
  { operation:'billing.subscriptions', section:'subscriptions', label:['查看订阅台账（仅网页）', 'Read subscription register (web only)'] },
  { operation:'billing.creditLedger', section:'credits', label:['查看积分流水（仅网页）', 'Read credit ledger (web only)'] },
  { operation:'billing.orders', section:'orders', label:['查询订单', 'View orders'] },
  { operation:'billing.payments', section:'payments', label:['查询支付记录', 'View payments'] },
  { operation:'billing.refunds', section:'refunds', label:['查询退款记录', 'View refunds'] },
  { operation:'ticket.list', section:'tickets', label:['查看工单及正文', 'Read support requests'] },
  { operation:'ticket.respond', section:'tickets', label:['回复工单', 'Reply to tickets'] },
  { operation:'ticket.resolve', section:'tickets', label:['关闭工单', 'Close tickets'] },
  { operation:'ticket.reopenAny', section:'tickets', label:['重开工单','Reopen tickets'] },
  { operation:'post.publish', section:'posts', label:['发布与编辑文章', 'Publish and edit posts'] },
  { operation:'post.remove', section:'posts', label:['移除文章', 'Remove posts'] },
]

export const delegations = new Map(builtins.map(({operation,section,label}) => [operation,{section,label}]))
export const projectPages = new Map<string,PublicPage>()
export const projectLists = new Set<string>()
const registered: Record<string,ProjectModule> = projectModules
const localized = (value: Localized) => Array.isArray(value) && value.length === 2 &&
  value.every(item => typeof item === 'string' && item.trim())

// 项目只能声明自己的页面和操作。所有新增页面默认不索引，管理操作默认不可委派。
for (const [key, module] of Object.entries(registered)) {
  for (const page of module.publicPages ?? []) {
    if (!module.routes.includes(page.path) || !/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(page.path) ||
        projectPages.has(page.path) || !localized(page.title) || !localized(page.description))
      throw Error('无效项目公开页 ' + key + ' ' + page.path)
    projectPages.set(page.path,page)
  }
  for (const {operation,section,label} of module.delegations ?? []) {
    if (!module.operations.includes(operation) || delegations.has(operation) || !localized(label) ||
        !/^[a-z][\w-]*$/.test(section) || builtins.some(scope => scope.section === section))
      throw Error('无效项目委派 ' + key + ' ' + operation)
    delegations.set(operation,{section,label})
  }
  for (const name of module.lists ?? []) {
    if (!module.operations.includes(name) || projectLists.has(name)) throw Error('无效项目列表 ' + key + ' ' + name)
    projectLists.add(name)
  }
}

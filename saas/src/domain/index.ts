import { projectLists } from '../contracts/capabilities.ts'
import { queries } from './queries.ts'
import { community } from './community.ts'
import { requireItem, type Context, type DomainState } from './model.ts'
import { adminView, workspace } from './view.ts'
import { operation } from './operation.ts'
import { domainModules } from './modules.ts'

export { delegable } from './operation.ts'
export { initial } from './model.ts'
export type { Context, DomainState, User } from './model.ts'
export { view } from './view.ts'

const actions = [
  ...queries,
  ...community,
  ...domainModules.flatMap(module => module.actions),
  operation("user", "workspace.read", "读取个人工作区", {}, {}, workspace, { read: true, workspaceRead: true }),
  operation("admin", "site.health", "读取本站队列数量和异常概况（不含用户记录）", {}, {}, () => ({}), { read: true }),
  operation("admin", "admin.read", "读取商品目录和运营概要", {}, {}, adminView, { read: true }),
]

const byName = new Map(actions.map(action => [action.meta.name, action]))
if (byName.size !== actions.length) throw new Error('重复注册领域操作')
for (const name of projectLists) {
  if (!queries.some(query => query.meta.name === name && !query.meta.write)) throw Error('项目列表未绑定只读查询 ' + name)
}
export const rulesFor = (name: string) => byName.get(name)?.rules
export const operations = actions.map(action => action.meta)

export function execute(s: DomainState, ctx: Context, name: string, input: Record<string, unknown>): unknown {
  const action = requireItem(byName.get(name))
  if (action.meta.write)
    for (const feature of domainModules) feature.beforeWrite?.(s, ctx, name, input)
  return action.run(s, ctx, input)
}

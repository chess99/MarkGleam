import type { ModuleStore } from './module.ts'
import { projectStores } from './project.ts'
import redeem from '../modules/redeem/store.ts'
import billing from '../modules/billing/store.ts'
import affiliate from '../modules/affiliate/store.ts'
import agents from '../modules/agents/store.ts'
import ai from '../modules/ai/store.ts'
import content from '../modules/content/store.ts'
import showcase from '../modules/showcase/store.ts'
import support from '../modules/support/store.ts'

export const moduleStores: readonly ModuleStore[] = [billing, redeem, affiliate, agents, ai, content, showcase, support, ...projectStores]

// 已停用模块仍要为历史订单释放预占。
export const holdStores = () => moduleStores.flatMap(m => m.creditHolds ? [m.creditHolds] : [])

import { enabled } from '../product.ts'
export { visible } from '../product.ts'
import { projectUi } from './project.ts'
import type { InstalledUi } from './module.ts'
import ai from '../modules/ai/ui.tsx'
import redeem from '../modules/redeem/ui.tsx'
import billing from '../modules/billing/ui.tsx'
import content from '../modules/content/ui.tsx'
import showcase from '../modules/showcase/ui.tsx'
import affiliate from '../modules/affiliate/ui.tsx'
import support from '../modules/support/ui.tsx'
import agents from '../modules/agents/ui.tsx'

const builtins = { ai, billing, redeem, content, showcase, affiliate, support, agents }
const installedUi: readonly InstalledUi[] = [
  ...Object.entries(builtins).map(([feature, ui]) => ({ feature, ...ui })),
  ...projectUi,
]

export const uiModules = installedUi.filter((module) => enabled(module.feature))

export function navigation(t: (zh: string, en: string) => string) {
  return uiModules
    .flatMap((module) => module.navigation ?? [])
    .sort(([a], [b]) => a - b)
    .map(([, path, zh, en]) => [path, t(zh, en)])
}

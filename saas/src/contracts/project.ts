import manifest from './project.json' with { type: 'json' }
import type { ProjectModule } from './capabilities.ts'

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const strings = (items: unknown): items is string[] =>
  Array.isArray(items) && items.every(item => typeof item === 'string' && item.trim() === item && !!item)
const labels = (value: unknown) => strings(value) && value.length === 2

function valid(entry: unknown): entry is ProjectModule {
  if (!record(entry) || typeof entry.version !== 'number' || !Number.isSafeInteger(entry.version) || entry.version < 1) return false
  if (![entry.deps, entry.tables, entry.operations, entry.routes].every(strings)) return false
  if (![entry.lists, entry.platformActions].every(items => items === undefined || strings(items))) return false
  const { settlement, publicPages, delegations } = entry
  if (settlement !== undefined && (!record(settlement) ||
      settlement.plans !== undefined && !strings(settlement.plans) ||
      settlement.recorded !== undefined && settlement.recorded !== 'commission')) return false
  if (publicPages !== undefined && (!Array.isArray(publicPages) || !publicPages.every(page =>
    record(page) && typeof page.path === 'string' && labels(page.title) && labels(page.description)))) return false
  return delegations === undefined || Array.isArray(delegations) && delegations.every(item =>
    record(item) && typeof item.operation === 'string' && typeof item.section === 'string' && labels(item.label))
}

export function parseProjectModules(value: unknown): Record<string, ProjectModule> {
  if (!record(value)) throw Error('src/contracts/project.json 必须是项目模块对象')
  const result: Record<string, ProjectModule> = {}
  for (const [key, spec] of Object.entries(value)) {
    if (!/^[a-z][a-z0-9_-]*$/.test(key) || key in result || key === 'core' || !valid(spec))
      throw Error('无效项目模块 ' + key)
    if (new Set(spec.deps).size !== spec.deps.length) throw Error('项目模块依赖重复 ' + key)
    result[key] = spec
  }
  const done = new Set<string>(), visiting = new Set<string>()
  function visit(key: string) {
    if (done.has(key)) return
    if (visiting.has(key)) throw Error('项目模块依赖存在环 ' + key)
    visiting.add(key)
    for (const dep of result[key].deps) if (Object.hasOwn(result, dep)) visit(dep)
    visiting.delete(key)
    done.add(key)
  }
  Object.keys(result).forEach(visit)
  return result
}

export function validateProjectDependencies(project: Record<string, ProjectModule>, builtins: string[], features: string[]) {
  for (const [key, spec] of Object.entries(project)) {
    if (builtins.includes(key)) throw Error('项目模块与内置模块重名 ' + key)
    for (const dep of spec.deps) {
      if (!Object.hasOwn(project, dep) && !features.includes(dep))
        throw Error('项目模块 ' + key + ' 依赖 ' + dep + '，请先启用该模块或调整项目依赖')
    }
  }
}

export const projectModules = parseProjectModules(manifest)

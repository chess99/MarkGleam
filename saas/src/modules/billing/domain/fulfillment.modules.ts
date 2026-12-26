import { domainModules } from '../../../domain/modules.ts'

// 依赖拓扑确保订阅先于积分，第三方履约在计费之后执行。
export function builtins(enabled: (feature: string) => boolean) {
  return domainModules.flatMap(module => enabled(module.name) ? module.fulfillment ?? [] : [])
}

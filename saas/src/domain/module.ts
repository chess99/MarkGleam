import type { Context, DomainState, User } from './model.ts'
import type { Order } from '../modules/billing/domain/model.ts'
import type { operation } from './operation.ts'

export type RefundEffects = NonNullable<NonNullable<Order['stripeRefund']>['effects']>
export type Fulfillment = {
  id: string
  paid(s: DomainState, order: Order, now: number): undefined
  refunded(s: DomainState, order: Order, now: number, effects?: RefundEffects): undefined
  refundedBeforeGrant?(s: DomainState, order: Order, now: number): undefined
}
export type Action = ReturnType<typeof operation>
export type TenonModule = {
  name: string
  actions: Action[]
  queries: Action[]
  approvalQuote?(s: DomainState, name: string, input: Record<string, unknown>, result: unknown): Record<string, unknown> | undefined
  fulfillment?: Fulfillment[]
  creditHolds?: {
    reserved(s: DomainState, userId: string): number
    cancel(s: DomainState, userId: string, batchId: string, now: number): undefined
  }
  signup?(s: DomainState, user: User, now: number, ref?: string): boolean | void
  beforeWrite?(s: DomainState, ctx: Context, name: string, input: Record<string, unknown>): void
}

export function validateDomainModules(modules: readonly TenonModule[]) {
  const ids = new Set<string>()
  for (const module of modules) for (const handler of module.fulfillment ?? []) {
    const id = handler.id.trim()
    if (!id || id !== handler.id || ids.has(id)) throw Error('履约处理器编号为空或已注册 ' + id)
    ids.add(id)
  }
}

import type { publicOrder } from '../domain/view'
import type { Plan } from '../domain/model'
import { money, type State } from '../../../ui/common'

export type Order = ReturnType<typeof publicOrder>
// 管理列表的委派视图只返回汇总字段。商品名称和积分仅对站点管理员可见。
export type OrderSummary = Pick<Order, 'id' | 'userId' | 'status' | 'createdAt' | 'planId' | 'amount'> &
  Partial<Pick<Order, 'planName' | 'credits' | 'currency' | 'paymentProvider' | 'paidAt' | 'refundedAt'>> &
  { userName?: string }

export const domestic = (key: string) => key === 'wechat' || key === 'alipay'

// 按商品选择可用渠道。已开始结账的订单沿用原渠道，不能用新商品映射替换它。
export function paymentOptions(
  providers: State['providers'],
  sandbox: boolean,
  item: Pick<Plan, 'id' | 'interval' | 'price' | 'cnyPrice'> | Order,
  prepaid = false,
) {
  const order = 'planId' in item ? item : undefined
  if (!order && providers.salesPaused) return { channels: [], price: '' }
  const planId = order?.planId ?? item.id
  const usdPrice = 'price' in item ? item.price : item.amount
  if (sandbox) return { channels: [], price: money(usdPrice) }
  const channels = (providers.payments ?? []).filter(key => {
    if (order?.paymentProvider && order.paymentProvider !== key) return false
    if (domestic(key)) return !!item.cnyPrice
    if (key !== 'creem' || order?.paymentProvider === key) return true
    return providers.creemOneTimePlans?.includes(planId) ||
      (item.interval !== 'once' && !prepaid && !order?.manualRenewal && providers.creemAutoPlans?.includes(planId))
  })
  const prices = []
  if (channels.some(key => !domestic(key))) prices.push(money(usdPrice))
  if (item.cnyPrice && channels.some(domestic)) prices.push(money(item.cnyPrice, 'CNY'))
  return { channels, price: prices.join(' / ') }
}

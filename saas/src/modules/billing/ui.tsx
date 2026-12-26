import { lazy } from 'react'
import { product } from '../../product'
import { Boxes, CircleDollarSign, ClipboardList, LayoutDashboard, Receipt, Wallet } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  navigation: [[40, '/pricing', '定价', 'Pricing']],
  account: [
    [20, '/settings/billing', '会员与账单', 'Billing', Wallet],
    [21, '/settings/payments', '订单记录', 'Payments', Receipt],
    ...(!product.lifetime ? [[22, '/settings/credits', '积分明细', 'Credits', CircleDollarSign] as const] : []),
  ],
  Checkout: lazy(() => import('./ui/Billing').then((m) => ({ default: m.Checkout }))),
  Overview: lazy(() => import('./ui/PeriodReport').then((m) => ({ default: m.PeriodReport }))),
  UserActions: lazy(() => import('./ui/Benefits').then((m) => ({ default: m.UserActions }))),
  UserTools: lazy(() => import('./ui/Benefits').then((m) => ({ default: m.UserTools }))),
  userTabs: [
    ['rights', '权益', 'Benefits', lazy(() => import('./ui/Rights').then((m) => ({ default: m.Rights })))],
    ['orders', '订单', 'Orders', lazy(() => import('./ui/Admin').then((m) => ({ default: m.UserOrders })))],
  ],
  menu: [
    ['commerce', 'catalog', '商品', 'Catalog', Boxes],
    ['commerce', 'orders', '订单', 'Orders', ClipboardList],
    ['commerce', 'payments', '支付记录', 'Payments', Receipt],
    ['commerce', 'refunds', '退款记录', 'Refunds', CircleDollarSign],
    ['commerce', 'subscriptions', '订阅台账', 'Subscriptions', ClipboardList],
    ['commerce', 'credits', '积分流水', 'Credit ledger', Wallet],
    ['commerce', 'cohorts', '注册同期群', 'Signup cohorts', LayoutDashboard],
    ['commerce', 'period', '期间对比', 'Period report', Receipt],
  ],
  Panel: lazy(() => import('./ui/Admin')),
} satisfies ModuleUi

import { lazy } from 'react'
import { Wallet } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  account: [[30, '/settings/affiliates', '邀请奖励', 'Referrals', Wallet]],
  menu: [['commerce', 'affiliate', '佣金与提现', 'Referrals', Wallet]],
  Panel: lazy(() => import('./ui/Admin')),
} satisfies ModuleUi

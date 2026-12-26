import { lazy } from 'react'
import { Gift } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  account: [[23, '/settings/redeem', '兑换码', 'Redeem', Gift]],
  menu: [['commerce', 'codes', '兑换码', 'Codes', Gift]],
  Panel: lazy(() => import('./ui/Admin')),
} satisfies ModuleUi

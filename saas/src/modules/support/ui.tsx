import { lazy } from 'react'
import { Headphones } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  account: [[40, '/settings/tickets', '支持工单', 'Support', Headphones]],
  menu: [['workspace', 'tickets', '工单', 'Support', Headphones]],
  Panel: lazy(() => import('./ui/Admin')),
} satisfies ModuleUi

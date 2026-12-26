import { lazy } from 'react'
import { TicketCheck } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  navigation: [[30, '/showcase', '发现', 'Explore']],
  menu: [['content', 'submissions', '投稿', 'Submissions', TicketCheck]],
  Panel: lazy(() => import('./ui/Admin')),
} satisfies ModuleUi

import { lazy } from 'react'
import { Workflow } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  navigation: [
    [10, '/create', '创作台', 'Create'],
    [20, '/chat', '对话', 'Chat'],
  ],
  account: [[10, '/studio', '作品库', 'Library', Workflow]],
  userTabs: [['tasks', '任务', 'Tasks', lazy(() => import('./ui/Admin'))]],
  menu: [['workspace', 'tasks', '生成任务', 'Tasks', Workflow]],
  Panel: lazy(() => import('./ui/Admin').then((m) => ({ default: m.TaskPanel }))),
} satisfies ModuleUi

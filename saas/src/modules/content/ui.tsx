import { lazy } from 'react'
import { BookOpen } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  navigation: [[50, '/blog', '博客', 'Blog']],
  menu: [['content', 'posts', '博客', 'Posts', BookOpen]],
  Panel: lazy(() => import('./ui/Journal').then(({ Posts }) => ({ default: Posts }))),
} satisfies ModuleUi

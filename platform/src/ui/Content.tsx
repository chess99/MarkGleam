import { lazy } from 'react'
import { Link } from '@tanstack/react-router'
import { enabled } from '../product'
import { Busy, Empty, Retry, useUi } from './common'
import { DocumentPage } from '../components/blocks/document-page'

const Help = lazy(() => import('./Help').then(m => ({ default: m.Help })))
const Journal = lazy(() => import('./Journal').then(m => ({ default: m.Journal }))) // @only content
const Article = lazy(() => import('./Journal').then(m => ({ default: m.Article }))) // @only content
const UseCases = lazy(() => import('./Journal').then(m => ({ default: m.UseCases }))) // @only content
const ApiExplorer = lazy(() => import('./ApiExplorer').then(m => ({ default: m.ApiExplorer }))) // @only agents
const Showcase = lazy(() => import('./Showcase').then(m => ({ default: m.Showcase }))) // @only showcase

export const DocsPage = lazy(() => import('./MarkdownDocument').then(m => ({ default: m.MarkdownDocument })))

export function Content({ missing = false }: { missing?: boolean }) {
  const { article, path, t, en } = useUi()
  if (!missing) {
    if (path === '/showcase') return <Showcase /> // @only showcase
    if (path === '/cases') return <UseCases /> // @only content
    if (path === '/docs') return <DocsPage />
    if (enabled('agents') && path === '/api-explorer') return <ApiExplorer /> // @only agents
    if (path === '/help') return <Help key={String(en)} />
    if (['/privacy', '/terms', '/changelog'].includes(path)) return <DocsPage />
    // @module content
    if (path === '/blog') return <Journal />
    if (path.startsWith('/blog/')) {
      if (article.value) return <Article post={article.value} />
      if (!article.error) return <Empty><Busy /></Empty>
      if (article.error.status !== 404) return <Retry {...article} />
    }
    // @end
  }
  return (
    <DocumentPage title={t('找不到页面', 'Page not found')}>
      <Link to="/">{t('返回首页', 'Home')}</Link>
    </DocumentPage>
  )
}

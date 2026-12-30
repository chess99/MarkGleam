import Markdown from 'react-markdown'
import { surfaceVisible } from '../../../contracts/site-presentation'
import { useEffect, useMemo, useState } from 'react'
import { Link } from '../../../ui/navigation'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { enabled, canUseAgents } from '../../../product'
import { DocumentPage, paperStyle } from '../../../components/blocks/document-page'
import { ChoiceField, SearchField } from '../../../components/blocks/editorial-fields'
import { Button, buttonVariants } from '../../../components/ui/button'
import type { ArticleData, PostsPage } from '../domain/model'
import { Busy, Empty, Pager, Retry, useRemote, useUi } from '../../../ui/common'
import { EditorialDesk } from './EditorialDesk'
import { image, styles } from '../../../domain/art'
import { visible } from '../../../ui/routes'
import site from '../../../site/journal.json'

const links = ['/', '/docs', '/help', '/pricing', '/sign-up', '/blog', '/showcase', '/cases', '/api-explorer', '/changelog', '/settings/tickets']
const textLink = 'inline-flex w-fit items-center gap-2 font-semibold text-accent-foreground underline-offset-4 hover:underline'
function Action({ path, label }: { path: string; label: string }) {
  const {state}=useUi()
  if (path === '/api-explorer' && !canUseAgents(state.user)) return null
  if (path === '/sign-up' && state.user) return null
  return links.includes(path) && visible(path) && surfaceVisible(path,state.site) ? (
    <Link className={textLink} to={path}>{label}<ArrowRight aria-hidden="true" className="size-4"/></Link>
  ) : null
}

function Cover({ style, title, className }: { style: string; title: string; className: string }) {
  const src = useMemo(() => styles.some(v => v === style)
    ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(image(title, style + ':3:4')) : '', [style, title])
  return src ? <img src={src} width={216} height={288} className={'aspect-3/4 object-cover shadow-paper ' + className} alt=""/> : null
}

export function UseCases() {
  const { t, en } = useUi()
  const lang = Number(en)
  return <DocumentPage title={t('应用案例', 'Use cases')}>
    {site.cases.map(item => <section key={item.title[0]} className={paperStyle + ' grid items-center gap-6 sm:grid-cols-[minmax(100px,180px)_1fr] sm:gap-10'}>
      <Cover style={item.art} title={item.cover[lang]} className="w-28 justify-self-center sm:w-full"/>
      <div className="grid min-w-0 gap-3">
        <h2 className="text-xl font-bold tracking-tight">{item.title[lang]}</h2>
        <p className="text-muted-foreground">{item.goal[lang]}</p>
        <ol className="list-decimal space-y-2 ps-6 leading-relaxed marker:font-semibold marker:text-accent-foreground">
          {item.steps.map(([zh, eng]) => <li className="ps-1" key={zh}>{t(zh, eng)}</li>)}
        </ol>
        <Action path={item.path} label={item.action[lang]}/>
      </div>
    </section>)}
    {!site.cases.length && <Empty/>}
  </DocumentPage>
}

// 只允许页面内链接、站内相对路径及完整 HTTPS 链接。仅文章内已登记的图片路径可展示。
function safeUrl(value: string) {
  if (!value || /[\u0000-\u001f\\]/u.test(value)) return ''
  if (value.startsWith('#') || /^\/(?!\/)/.test(value)) return value
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {}
  return ''
}
const bodyStyle = [
  'min-w-0 text-base leading-[1.85] text-foreground [&_p]:my-3 [&_hr]:my-6 [&_hr]:border-border',
  '[&_h2]:mt-7 [&_h2]:mb-3 [&_h2]:text-2xl [&_h2]:font-bold [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-bold [&_h4]:mt-4 [&_h4]:font-semibold',
  '[&_a]:text-accent-foreground [&_a]:underline [&_a]:underline-offset-4 [&_ol]:list-decimal [&_ul]:list-disc [&_ul]:ps-6 [&_ol]:ps-6',
  '[&_blockquote]:my-5 [&_blockquote]:border-s-3 [&_blockquote]:border-mark [&_blockquote]:ps-4 [&_blockquote]:text-muted-foreground',
  '[&_code]:rounded-md [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-sm [&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-control [&_pre]:bg-muted [&_pre]:p-4 [&_pre_code]:p-0',
].join(' ')
export function Body({ value, previewId }: { value: string; previewId?: string }) {
  return <div data-slot="article-body" className={bodyStyle}>
      <Markdown skipHtml urlTransform={safeUrl}
        allowedElements={['p', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'em', 'code', 'pre', 'blockquote', 'hr', 'br', 'a', 'img']}
        components={{
          h1: ({children}) => <h2>{children}</h2>,
          img: ({alt, src}) => typeof src === 'string' && /^\/api\/blog-images\/[0-9a-f-]{36}$/.test(src)
            ? <img alt={alt ?? ''} loading="lazy" className="my-4 h-auto max-w-full rounded-control"
              src={previewId ? '/api/editorial/' + previewId + '/images/' + src.slice(17) : src}/> : <span>{alt}</span>,
          a: ({href, children}) => href ? <a href={href} rel="noreferrer noopener nofollow">{children}</a> : <>{children}</>,
        }}>{value}</Markdown>
  </div>
}

function Published({ time }: { time: number }) {
  const { en } = useUi()
  const [local, setLocal] = useState(false)
  useEffect(() => setLocal(true), [])
  const date = new Date(time)
  return <time dateTime={date.toISOString()}>{date.toLocaleDateString(en ? 'en' : 'zh-CN', { timeZone: local ? undefined : 'UTC' })}</time>
}

export function Article({ post }: { post: ArticleData }) {
  const { t } = useUi()
  return <main className="mx-auto grid w-full max-w-[790px] gap-7 px-5 pt-8 pb-16 sm:px-8 sm:pt-12">
    <Link to="/blog" className={textLink}><ArrowLeft aria-hidden="true" className="size-4"/>{t('博客', 'Blog')}</Link>
    <header className="grid gap-3 border-b border-border pb-6">
      <p className="text-sm text-muted-foreground">{post.category && post.category + ' · '}<Published time={post.createdAt}/></p>
      <h1 className="text-3xl leading-tight font-bold tracking-tight sm:text-4xl">{post.title}</h1>
    </header>
    {post.cover && <img alt="" className="h-auto max-w-full rounded-card" src={'/api/blog-images/' + post.cover}/>}
    <article><Body value={post.body}/></article>
    {post.related.length > 0 && <nav aria-label={t('继续阅读', 'Read more')} className="grid gap-3 border-t border-border pt-6">
      <h2 className="text-xl font-bold">{t('继续阅读', 'Read more')}</h2>
      {post.related.map(other => <Link key={other.id} to={'/blog/' + encodeURIComponent(other.slug)} className={textLink}>
        {other.title}<ArrowRight aria-hidden="true" className="size-4 shrink-0"/>
      </Link>)}
    </nav>}
  </main>
}

export function Journal() {
  const { t, en, state: { admin,site:appearance }, initialPosts } = useUi()
  const [query, search] = useState(''), [category, filter] = useState(''), [page, turn] = useState(0)
  const size = 10
  const params = new URLSearchParams({query: query.trim(), category, limit: String(size), offset: String(page * size)})
  const initial = !query.trim() && !category && !page ? initialPosts : undefined
  const remote = useRemote<PostsPage>(initial ? '' : 'posts?' + params, undefined, undefined, query.trim() ? 200 : 0)
  const result = initial ? { ...remote, value: initial } : remote
  const found = result.value?.items ?? []
  const [categories, setCategories] = useState<string[]>(initialPosts?.categories ?? [])
  useEffect(() => { if (result.value) setCategories(result.value.categories) }, [result.value])
  const hero = site.marketing, lang = Number(en)
  return <DocumentPage title={t('博客', 'Blog')} action={enabled('showcase') && appearance.showcaseVisible &&
    <Link className={buttonVariants({variant:'outline'})} to="/showcase">{t('发现项目', 'Explore projects')}<ArrowRight/></Link>}>
    {hero.enabled && !query && !category &&
      <section className="relative isolate grid min-h-52 grid-cols-[minmax(0,1fr)_24%] items-center gap-4 overflow-hidden rounded-card border border-border bg-accent p-5 sm:min-h-64 sm:px-10">
        <div className="grid min-w-0 gap-4">
          <h2 className="text-2xl leading-tight font-bold tracking-tight sm:text-4xl">{hero.title[lang]}</h2>
          <p className="max-w-prose leading-relaxed text-muted-foreground">{hero.summary[lang]}</p>
          <Action path={hero.path} label={hero.action[lang]}/>
        </div>
        <Cover style={hero.art} title={hero.cover[lang]} className="w-full max-w-40 rotate-6 justify-self-center"/>
      </section>}
    <div role="search" aria-label={t('筛选文章', 'Filter articles')} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="flex-1"><SearchField label={t('搜索标题或正文', 'Search posts')} placeholder={t('搜索标题或正文', 'Search posts')}
        value={query} maxLength={254} onChange={e => { search(e.target.value); turn(0) }}/></div>
      {categories.length > 0 && <div className="min-w-40 sm:max-w-64">
        <ChoiceField hideLabel label={t('分类', 'Category')} value={category}
          change={v => { filter(v); turn(0) }} choices={[{value:'', label:t('全部分类', 'All categories')}, ...categories.map(value => ({value,label:value}))]}/>
      </div>}
    </div>
    {!!found.length && <ul aria-label={t('文章列表', 'Article list')} className="divide-y divide-border rounded-card border border-border bg-card px-5 sm:px-7">
      {found.map(p => <li key={p.id}><Link to={'/blog/' + encodeURIComponent(p.slug)} className="group flex items-center justify-between gap-4 py-5">
        <div className="grid min-w-0 flex-1 gap-1.5">
          <small className="text-muted-foreground">{p.category && p.category + ' · '}<Published time={p.createdAt}/></small>
          <h2 className="text-xl font-bold group-hover:text-accent-foreground">{p.title}</h2>
          <p className="text-muted-foreground">{p.excerpt}</p>
        </div>
        {p.cover && <img src={'/api/blog-images/' + p.cover} alt="" className="h-20 w-28 shrink-0 rounded-lg border border-border object-cover sm:h-24 sm:w-36" loading="lazy" />}
        <ArrowRight aria-hidden="true" className="size-5 shrink-0 text-accent-foreground"/>
      </Link></li>)}
    </ul>}
    <Pager label={t('博客', 'Blog')} page={page} turn={turn} loading={!result.value} more={(page + 1) * size < (result.value?.total ?? 0)}/>
    {result.error ? <Retry {...result}/> : !result.value ? <Empty><Busy/></Empty> : !found.length && (query || category) ?
      <Empty><Button variant="outline" onClick={() => { search(''); filter(''); turn(0) }}>{t('没有匹配的文章，清除筛选', 'No results. Clear filters')}</Button></Empty> :
      !found.length && <article className={paperStyle + ' grid gap-3'}>
        <h2 className="text-xl font-bold">{t('暂无文章', 'No articles yet')}</h2>
        {admin ? <Link className={textLink} to="/admin">{t('前往管理后台发布文章', 'Publish from Admin')} →</Link> :
          <Action path="/cases" label={t('阅读应用案例', 'Read use cases')}/>}
      </article>}
  </DocumentPage>
}

export function Posts() {
  return <EditorialDesk Preview={Body}/>
}

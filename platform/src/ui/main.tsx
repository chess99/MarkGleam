import { authSearch } from '../auth-return'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  useLocation,
  useNavigate,
} from '@tanstack/react-router'
import { Toast } from '../components/ui/toast'
import { Header } from '../components/blocks/navigation'
import { Button } from '../components/ui/button'
import '../styles/globals.css'
import { localized, unprefixed } from '../locale'
import { surfaceVisible } from '../contracts/site-presentation'
import { enabled, product } from '../product'
import { auth, profile, restricted, visible } from './routes'
import { Busy, Context, request, useUi, type ArticleData, type Order, type PostsPage, type Result, type ShowcasePage, type State } from './common'
import { ConfirmationProvider } from '../components/ui/confirmation'
import { Footer } from './Integrations'
import { Content } from './Content'
import { Launch } from './Launch'

const Admin = lazy(() => import('./Admin').then(m => ({ default: m.Admin })))
const Auth = lazy(() => import('./Account').then(m => ({ default: m.Auth })))
const Account = lazy(() => import('./Account').then(m => ({ default: m.Account })))
const Creator = lazy(() => import('./Creator').then(m => ({ default: m.Creator }))) // @only ai
const Studio = lazy(() => import('./Creator').then(m => ({ default: m.Studio }))) // @only ai
const Chat = lazy(() => import('./Chat').then(m => ({ default: m.Chat }))) // @only ai
const Pricing = lazy(() => import('./Pricing').then(m => ({ default: m.Pricing }))) // @only billing
const Billing = lazy(() => import('./Billing').then(m => ({ default: m.Billing }))) // @only billing
const Checkout = lazy(() => import('./Billing').then(m => ({ default: m.Checkout }))) // @only billing

export function HomePage() {
  const {state}=useUi()
  if(!surfaceVisible(product.home,state.site)) return <Launch/>
  if (!visible(product.home)) return <Content missing />
  if (product.home === '/welcome') return <Launch />
  if (product.home === '/') return <Creator /> // @only ai
  if (product.home === '/pricing') return <Pricing /> // @only billing
  return <Content />
}

export function Pages() {
  const { state, path } = useUi()
  if (!visible(path) || !surfaceVisible(path,state.site)) return <Content missing />
  if (path === '/welcome') return <Launch />
  if (path === '/create') return <Creator /> // @only ai
  if (path === product.home) return <HomePage />
  if (auth.includes(path) || (!state.user && restricted.includes(path))) return <Auth />
  // @module ai
  if (path === '/chat') return <Chat />
  if (path === '/studio') return <Studio />
  // @end
  // @module billing
  if (path === '/billing') return <Billing />
  if (path === '/pricing') return <Pricing />
  // @end
  if (profile.includes(path)) return <Account />
  if (path === '/admin' && ((state.admin && state.data.admin) || state.permissions?.length)) return <Admin />
  return <Content />
}
type ShellProps = {
  initialChinese: boolean
  initialState: State
  initialPosts?: PostsPage
  initialShowcase?: ShowcasePage
  initialArticle?: ArticleData
  origin?: string
  children?: ReactNode
}

export function TenonShell({ initialChinese, initialState, initialPosts, initialShowcase, initialArticle, origin, children }: ShellProps) {
  const locationPath = useLocation({select:l=>l.pathname.replace(/\/$/,'')})
  const alternateHref = useLocation({ select: l => localized(unprefixed(l.pathname), initialChinese === false) + l.searchStr + (l.hash ? '#' + l.hash : '') })
  const navigate = useNavigate()
  const reportPath = useLocation({ select:l=>unprefixed(l.pathname) })
  const lastMetric = useRef('')
  useEffect(() => {
    if(lastMetric.current===reportPath || (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl === true) return
    lastMetric.current=reportPath
    const event = ({ '/':'public_home','/welcome':'public_home','/pricing':'public_pricing',
      '/docs':'public_docs','/blog':'public_blog','/showcase':'public_showcase' } as Record<string,string>)[reportPath]
    if(!event) return
    void fetch('/api/events',{method:'POST',credentials:'same-origin',keepalive:true,
      headers:{'content-type':'application/json'},body:JSON.stringify({event})}).catch(()=>{})
  },[reportPath])

  const [state, set] = useState(initialState),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const path=locationPath || (surfaceVisible(product.home,state.site)?product.home:'/welcome')
  const en = !initialChinese
  const [theme, color] = useState('light')
  const [identityReady,identified]=useState(false)
  const [toast, notify] = useState('')
  const [clientOrigin, setOrigin] = useState(origin ?? '')
  const article = { value: initialArticle, reload: () => window.location.reload() }
  const [checkout, setCheckout] = useState<{ id: string; order?: Order }>(),
    [previewUrl, setPreviewUrl] = useState('')
  const t = (zh: string, eng: string) => (en ? eng : zh)
  const pay = (id: string, order?: Order) => setCheckout(id ? { id, order } : undefined)
  const go = (to: string) => void navigate({ to })
  const login = (redirect = path) => {
    void navigate({ to: '/register', search: authSearch(redirect, redirect === path ? window.location.search : '') })
  }
  const refresh = async () => {
    try {
      const params = new URLSearchParams({ offset: String(new Date().getTimezoneOffset()) })
      set(await request('state?' + params)); identified(true)
      fail('')
    } catch (err) {
      fail((err as Error).message)
    }
  }
  const running = useRef(false)
  async function run(name: string, params: object = {}, then?: (result: Result) => void) {
    if (running.current) return
    running.current = true
    lock(true)
    notify('')
    try {
      const result = await request(name.includes('/') ? name : 'actions/' + name, params)
      await refresh()
      let notifySuccess = !then && !result.pending
      // @module ai
      if (name === 'ai.finish' || name === 'ai/run') {
        notifySuccess = false
        if (result.status === 'failed')
          notify(t(result.error || '任务已失败，预占积分已释放',
            result.error === '等待生成超时' ? 'Task timed out. Reserved credits released.' : 'Task failed. Reserved credits released.'))
        else if (!then && result.status === 'succeeded') notify(t('已保存到作品库', 'Saved to library'))
      }
      // @end
      if (notifySuccess) notify(t('操作成功', 'Done'))
      then?.(result)
    } catch (err) {
      if (
        name === 'ai/run' || // @only ai
        (err as { status: number }).status === 401
      ) await refresh()
      notify((err as Error).message)
    } finally {
      running.current = false
      lock(false)
    }
  }
  useEffect(() => {
    setOrigin(window.location.origin)
    void refresh()
  }, [en])
  // SSR reloads on route navigation without replacing the signed-in account snapshot.
  useEffect(() => {
    set(current => current.site === initialState.site ? current : { ...current, site: initialState.site })
  }, [initialState.site])
  useEffect(() => {
    const media=window.matchMedia('(prefers-color-scheme: dark)')
    const root=document.documentElement
    Object.assign(root.dataset,{palette:state.site.palette,font:state.site.font,scale:state.site.textScale,layout:state.site.navigation})
    const apply=()=>{
    let next = state.site.defaultTheme
    try {
      const preference = localStorage.getItem('theme')
      if (preference === 'dark' || preference === 'light') next = preference
    } catch { /* Storage may be unavailable. */ }
    const resolved=next==='system' ? (media.matches?'dark':'light') : next
    root.dataset.theme=resolved; color(resolved)
    }
    apply(); media.addEventListener('change',apply); window.addEventListener('storage',apply)
    return ()=>{media.removeEventListener('change',apply); window.removeEventListener('storage',apply)}
  }, [state.site])
  // 浏览器原生校验的默认语言取自系统，随界面语言切换提示。
  useEffect(() => {
    function validate(event: Event) {
      const field = event.target
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
      field.setCustomValidity('')
      const v = field.validity
      const message = v.valueMissing
        ? t('请填写此项', 'Please fill in this field')
        : v.typeMismatch
          ? field.type === 'email'
            ? t('请输入有效的邮箱地址', 'Enter a valid email address')
            : t('请输入完整网址', 'Enter a valid URL')
          : v.tooShort
            ? t('请至少输入 ' + field.minLength + ' 个字符', 'Use at least ' + field.minLength + ' characters')
            : v.rangeUnderflow && field instanceof HTMLInputElement
              ? t('最小值为 ' + field.min, 'Minimum is ' + field.min)
              : v.rangeOverflow && field instanceof HTMLInputElement
                ? t('最大值为 ' + field.max, 'Maximum is ' + field.max)
                : field.required && field.type !== 'password' && !field.value.trim()
                  ? t('内容不能为空', 'Enter a value')
                  : ''
      field.setCustomValidity(message)
    }
    document.addEventListener('input', validate, true)
    document.addEventListener('invalid', validate, true)
    return () => {
      document.removeEventListener('input', validate, true)
      document.removeEventListener('invalid', validate, true)
    }
  }, [en])
  function switchTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try { localStorage.setItem('theme', next) } catch { /* Keep the choice for this visit. */ }
    color(next)
  }
  useEffect(() => {
    document.documentElement.lang = en ? 'en' : 'zh-CN'
  }, [en])
  useEffect(() => {
    if (toast) {
      const id = setTimeout(() => notify(''), 4400)
      return () => clearTimeout(id)
    }
  }, [toast])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path])
  if (!state || error)
    return (
      <div className="grid min-h-36 place-content-center gap-3 text-muted-foreground">
        {error ? (
          <>
            <p>{error}</p>
            <Button variant="outline" onClick={refresh}>{t('重试', 'Retry')}</Button>
          </>
        ) : (
          <Busy />
        )}
      </div>
    )
  return (
    <Context.Provider
      value={{ state, article, initialPosts, initialShowcase, origin: clientOrigin, path, en, t, go, toast, run, busy, refresh, pay, notify, login, previewUrl, setPreviewUrl }}
    >
      <ConfirmationProvider en={en}>
      <a href="#page-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-card focus:px-4 focus:py-2">{t('跳至主要内容', 'Skip to content')}</a>
      <Header alternateHref={alternateHref} theme={theme} toggle={switchTheme} />
      {state.site.notice && <aside className="border-b border-border bg-muted px-4 py-2.5 text-center text-foreground [overflow-wrap:anywhere]" aria-label={t('站点公告', 'Site notice')}>{en ? state.site.notice.en : state.site.notice.zh}</aside>}
      <div id="page-content" tabIndex={-1}><Suspense fallback={<Busy />}>{children ?? <Pages />}</Suspense></div>
      <Footer identityReady={identityReady} />
      {/* @module support */}
      {enabled('support') && surfaceVisible('/support',state.site) && state.user && path!=='/support' && <a
        className="fixed bottom-4 right-4 z-20 rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-accent-foreground shadow-md focus-visible:outline-2 focus-visible:outline-mark"
        href={localized('/support',!en)+'#new-ticket'}>{t('提交工单','Open support ticket')}</a>}
      {/* @end */}
      {/* @module billing */}
      {checkout && state.user && (
        <Suspense fallback={<Busy />}><Checkout key={checkout.id} id={checkout.id} initial={checkout.order} /></Suspense>
      )}
      {/* @end */}
      {toast && (
        <Toast message={toast} closeLabel={t('关闭', 'Close')} dismiss={() => notify('')} />
      )}
      </ConfirmationProvider>
    </Context.Provider>
  )
}

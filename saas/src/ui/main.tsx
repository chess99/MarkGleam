import { authSearch } from '../auth-return'
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useRouter } from '@tanstack/react-router'
import { Link, useNavigate } from './navigation'
import { Toast } from '../components/ui/toast'
import { Header } from '../components/blocks/navigation'
import '../styles/globals.css'
import { unprefixed } from '../locale'
import { surfaceVisible } from '../contracts/site-presentation'
import { enabled } from '../product'
import { uiModules } from './routes'
import type { Order } from '../modules/billing/ui/orders'
import type { PostsPage } from '../modules/content/domain/model'
import type { ShowcasePage } from '../modules/showcase/domain/model'
import { Busy, Context, request, type Result, type State } from './common'
import { ConfirmationProvider } from '../components/ui/confirmation'
import { Footer } from './Integrations'

const Checkout = uiModules.find(module => module.Checkout)?.Checkout

type ShellProps = {
  initialChinese: boolean
  initialState: State
  initialPosts?: PostsPage
  initialShowcase?: ShowcasePage
  origin?: string
  children?: ReactNode
}

export function TenonShell({ initialChinese, initialState: state, initialPosts, initialShowcase, origin, children }: ShellProps) {
  const router = useRouter()
  const search = useLocation({ select: location => location.searchStr })
  const navigate = useNavigate()
  const reportPath = useLocation({ select:l=>unprefixed(l.pathname) })
  const lastMetric = useRef('')
  useEffect(() => {
    if(lastMetric.current===reportPath || (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl === true) return
    lastMetric.current=reportPath
    const event = ({ '/':'public_home','/pricing':'public_pricing',
      '/docs':'public_docs','/blog':'public_blog','/showcase':'public_showcase' } as Record<string,string>)[reportPath]
    if(!event) return
    void fetch('/api/events',{method:'POST',credentials:'same-origin',keepalive:true,
      headers:{'content-type':'application/json'},body:JSON.stringify({event})}).catch(()=>{})
  },[reportPath])

  const path = reportPath.replace(/\/$/, '') || '/'
  const en = !initialChinese
  const [theme, color] = useState('light')
  const [toast, notify] = useState('')
  const [checkout, setCheckout] = useState<{ id: string; order?: Order }>(),
    [previewUrl, setPreviewUrl] = useState('')
  const t = (zh: string, eng: string) => (en ? eng : zh)
  const pay = (id: string, order?: Order) => setCheckout(id ? { id, order } : undefined)
  const go = (to: string) => void navigate({ to })
  const login = (redirect = path) => {
    void navigate({ to: '/sign-up', search: authSearch(redirect, redirect === path ? search : '') })
  }
  const refresh = async () => { await router.invalidate({ sync: true }) }
  const active = useRef(new Map<string, string>())
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  function publishPending() {
    setPending(new Set(active.current.values()))
  }
  async function run(name: string, params: object = {}, then?: (result: Result) => void) {
    // Coalesce repeated submits of one resource without retaining passwords or payment payloads.
    const input = params as Record<string, unknown>
    const key = JSON.stringify([state.user?.id, name, input.id, input.orderId, input.taskId, input.userId, input.ticketId])
    if (active.current.has(key)) {
      notify(t('这项操作正在处理中。', 'This action is already in progress.'))
      return
    }
    active.current.set(key, name)
    publishPending()
    notify('')
    try {
      const result = await request(name.includes('/') ? name : 'actions/' + name, params)
      // Authentication navigates immediately. The destination will read the new cookie.
      if (!['auth/login', 'auth/register', 'auth/logout', 'auth/delete', 'auth/one-tap', 'auth/reset', 'auth/verify', 'auth/forgot'].includes(name)) {
        await refresh()
      }
      let notifySuccess = !then && !result.pending
      if (name === 'ai.finish' || name === 'ai/run') {
        notifySuccess = false
        if (result.status === 'failed')
          notify(result.error || t('任务已失败，预占积分已释放', 'Task failed. Reserved credits released.'))
        else if (!then && result.status === 'succeeded') notify(t('已保存到作品库', 'Saved to library'))
      }
      if (notifySuccess) notify(t('操作成功', 'Done'))
      then?.(result)
    } catch (err) {
      if (
        name === 'ai/run' ||
        (err as { status: number }).status === 401
      ) await refresh()
      notify((err as Error).message)
    } finally {
      active.current.delete(key)
      publishPending()
    }
  }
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
  return (
    <Context.Provider
      value={{ state, initialPosts, initialShowcase, origin: origin ?? '', path, en, t, go, toast, run, pending, refresh, pay, notify, login, previewUrl, setPreviewUrl }}
    >
      <ConfirmationProvider en={en}>
      <a href="#page-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-card focus:px-4 focus:py-2">{t('跳至主要内容', 'Skip to content')}</a>
      <Header theme={theme} toggle={switchTheme} />
      {state.site.notice && <aside className="border-b border-border bg-muted px-4 py-2.5 text-center text-foreground [overflow-wrap:anywhere]" aria-label={t('站点公告', 'Site notice')}>{en ? state.site.notice.en : state.site.notice.zh}</aside>}
      <div id="page-content" tabIndex={-1}><Suspense fallback={<Busy />}>{children}</Suspense></div>
      <Footer />
      {enabled('support') && surfaceVisible('/settings/tickets',state.site) && state.user && !path.startsWith('/settings') && !path.startsWith('/admin') && path !== '/chat' && <Link
        className="fixed bottom-4 right-4 z-20 rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-accent-foreground shadow-md focus-visible:outline-2 focus-visible:outline-mark"
        to="/settings/tickets" hash="new-ticket">{t('提交工单','Open support ticket')}</Link>}
      {Checkout && checkout && state.user && (
        <Suspense fallback={<Busy />}><Checkout key={checkout.id} id={checkout.id} initial={checkout.order} /></Suspense>
      )}
      {toast && (
        <Toast message={toast} closeLabel={t('关闭', 'Close')} dismiss={() => notify('')} />
      )}
      </ConfirmationProvider>
    </Context.Provider>
  )
}

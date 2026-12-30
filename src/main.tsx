import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import product from '../saas/src/product.json'
import policy from './data/policies.json'
import { scheduleAnalytics } from './lib/analytics'
import './styles.css'
import './creator.css'
import './bootstrap.css'

const root = document.getElementById('root')!
const path = location.pathname.replace(/\/?$/, '/')
const locale = path.startsWith('/ja/') ? 'ja' : path.startsWith('/en/') ? 'en' : 'zh-CN'
const page = policy.pages.find((entry) => [entry.path, entry.enPath, entry.jaPath].includes(path))
const pricing = product.externalApp.pricing.includes(path)

async function start() {
  if (page || pricing) {
    document.documentElement.lang = locale
    let content
    if (page) {
      const { PolicyPage } = await import('./components/PolicyPage')
      document.title = page.title[locale] + ' · MarkGleam'
      content = <PolicyPage page={page} locale={locale} />
    } else {
      const { PricingPage } = await import('./components/PricingPage')
      const amount = root.querySelector<HTMLElement>('[data-current-price]')?.dataset.currentPrice
      content = (
        <PricingPage
          locale={locale}
          initialPrice={amount ? Number(amount) : undefined}
          initialPaused={!!root.querySelector('[data-sales-paused]:not([hidden])')}
        />
      )
    }
    const view = <StrictMode>{content}</StrictMode>
    // 开发服务器使用空入口，构建出的公开页复用原有 DOM 及阅读位置。
    if (root.hasAttribute('data-prerendered')) hydrateRoot(root, view)
    else createRoot(root).render(view)
  } else {
    const { editorView } = await import('./editor')
    createRoot(root).render(<StrictMode>{editorView(path)}</StrictMode>)
  }

  if (page) return
  scheduleAnalytics()
  const event = pricing
    ? 'public_pricing'
    : product.externalApp.home.includes(path)
      ? 'public_home'
      : null
  if (
    event &&
    !(navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl
  ) {
    void fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      keepalive: true,
    }).catch(() => {})
  }
}

if (!document.documentElement.hasAttribute('data-redirecting')) {
  void start().catch((error) => {
    document.documentElement.dataset.loadError = ''
    console.error(error)
  })
}

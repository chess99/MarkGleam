const GOOGLE_MEASUREMENT_ID =
  import.meta.env?.VITE_GOOGLE_MEASUREMENT_ID || 'G-XRTY7G7G3Y'
const BAIDU_SITE_ID =
  import.meta.env?.VITE_BAIDU_ANALYTICS_ID ||
  '4c713833827d4fad6f6bc4800c163cee'

type AnalyticsValue = string | number | boolean
type AnalyticsProperties = Record<string, AnalyticsValue>

declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: (...args: unknown[]) => void
    _hmt?: unknown[][]
  }
}

let initialized = false
const consentKey = 'markgleam-analytics-until'
const retention = 180 * 24 * 60 * 60 * 1000
export const privacySignal = () =>
  typeof navigator !== 'undefined' && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true

export const analyticsAllowed = () => {
  if (privacySignal()) return false
  try {
    const remaining = Number(localStorage.getItem(consentKey)) - Date.now()
    return remaining > 0 && remaining <= retention
  } catch {
    return false
  }
}

export const setAnalyticsAllowed = (allowed: boolean) => {
  if (allowed && !privacySignal()) localStorage.setItem(consentKey, String(Date.now() + retention))
  else localStorage.removeItem(consentKey)
}

const isLocalPreview = () =>
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

const appendAsyncScript = (src: string) => {
  if (document.querySelector(`script[src="${src}"]`)) return
  const script = document.createElement('script')
  script.async = true
  script.src = src
  document.head.appendChild(script)
}

const initializeAnalytics = () => {
  // 避免把支付机构附加的回跳参数或订单标识发送给分析服务。
  if (initialized || location.hostname !== 'markgleam.com' || location.search || !analyticsAllowed()) return
  initialized = true

  window.dataLayer = window.dataLayer || []
  window.gtag = (...args: unknown[]) => {
    window.dataLayer?.push(args)
  }
  window.gtag('js', new Date())
  window.gtag('config', GOOGLE_MEASUREMENT_ID, {
    send_page_view: true,
  })
  appendAsyncScript(
    `https://www.googletagmanager.com/gtag/js?id=${GOOGLE_MEASUREMENT_ID}`,
  )

  window._hmt = window._hmt || []
  appendAsyncScript(`https://hm.baidu.com/hm.js?${BAIDU_SITE_ID}`)
}

const initializeWhenIdle = () => {
  if (window.requestIdleCallback) {
    window.requestIdleCallback(initializeAnalytics, { timeout: 4000 })
    return
  }
  window.setTimeout(initializeAnalytics, 1500)
}

export const scheduleAnalytics = () => {
  if (!import.meta.env.PROD || isLocalPreview()) return
  // 在其他标签页撤销后，停止已加载的分析服务，不刷新正在编辑的文稿。
  window.addEventListener('storage', (event) => {
    if ((event.key === null || event.key === consentKey) && initialized && !analyticsAllowed()) {
      Reflect.set(window, 'ga-disable-' + GOOGLE_MEASUREMENT_ID, true)
      window._hmt?.push(['_setAutoPageview', false])
    }
  })
  if (document.readyState === 'complete') {
    initializeWhenIdle()
    return
  }
  window.addEventListener('load', initializeWhenIdle, { once: true })
}

export const trackEvent = (
  name: string,
  properties: AnalyticsProperties = {},
) => {
  if (!import.meta.env.PROD || !analyticsAllowed() || location.search) return
  initializeAnalytics()
  if (!initialized) return
  window.gtag?.('event', name, properties)
  window._hmt?.push([
    '_trackEvent',
    'product',
    name,
    JSON.stringify(properties),
  ])
}

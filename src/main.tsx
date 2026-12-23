import policy from './data/policies.json'
import { PolicyPage } from './components/PolicyPage'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import App from './App'
import { AccountProvider } from './components/AccountProvider'
import { scheduleAnalytics } from './lib/analytics'
import './styles.css'
import './creator.css'

const root = document.getElementById('root')!
root.replaceChildren()

const path = location.pathname.replace(/\/?$/, '/')
const page = policy.pages.find((entry) => [entry.path, entry.enPath, entry.jaPath].includes(path))
const locale = path.startsWith('/ja/') ? 'ja' : path.startsWith('/en/') ? 'en' : 'zh-CN'
if (page) {
  document.documentElement.lang = locale
  document.title = page.title[locale] + ' · MarkGleam'
}
createRoot(root).render(
  <StrictMode>
    {page ? (
      <PolicyPage page={page} locale={locale} />
    ) : (
      <AccountProvider>
        <App />
      </AccountProvider>
    )}
  </StrictMode>,
)

if (!page) scheduleAnalytics()

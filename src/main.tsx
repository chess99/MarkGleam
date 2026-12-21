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

createRoot(root).render(
  <StrictMode>
    <AccountProvider>
      <App />
    </AccountProvider>
  </StrictMode>,
)

scheduleAnalytics()

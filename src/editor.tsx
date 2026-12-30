import App from './App'
import { AccountProvider } from './components/AccountProvider'
import { initializeTool } from './lib/initializeTool'
import { takePreviewSuppression } from './lib/preferences'
import { useAppStore } from './store'

function setPreviewSuppressed(suppressed: boolean) {
  const state = useAppStore.getState()
  if (state.proPreviewSuppressed !== suppressed) state.setProPreviewSuppressed(suppressed)
}

export function editorView(path: string) {
  const resolved = initializeTool(path)
  if (takePreviewSuppression()) setPreviewSuppressed(true)
  return (
    <AccountProvider onPreviewChange={setPreviewSuppressed}>
      <App resolvedPage={resolved} />
    </AccountProvider>
  )
}

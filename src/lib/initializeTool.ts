import { getLocalizedEditorSample, resolveToolPage, toolPages } from '../data/toolPages'
import { getToolSample } from '../data/toolSamples'
import { useAppStore } from '../store'
import type { ToolId } from '../types'
import { getRouteDefaults } from './toolDefaults'
import { restoreToolSession } from './toolSession'

// 预览第一次挂载就会请求对应的渲染器。先恢复目标工具和草稿，避免为上一个工具下载依赖。
export function initializeTool(path: string) {
  const resolved = resolveToolPage(path)
  if (!resolved) return
  const { page, locale } = resolved
  const state = useAppStore.getState()
  if (state.locale !== locale) state.syncLocale(locale)
  state.setToolId(page.id as ToolId)
  state.applyRouteDefaults(
    page.id === 'visual-workspace' ? undefined : getRouteDefaults(page.defaults),
  )
  restoreToolSession()

  const { inputKind, markdown, setMarkdown } = useAppStore.getState()
  const sample = getLocalizedEditorSample(page, locale)
  if (
    markdown !== sample &&
    (markdown === getToolSample(inputKind) ||
      toolPages.some((candidate) => Object.values(candidate.sample).includes(markdown)))
  ) {
    setMarkdown(sample)
  }
  return resolved
}

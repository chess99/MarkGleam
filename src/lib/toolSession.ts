import { useAppStore } from '../store'

const key = 'markgleam-tool-session'

// 专用工具的推荐字段不会写入全局工作区。在同一标签页往返登录、结账时单独保留它们。
function pick<T extends object>(value: T, keys: (keyof T)[]) {
  const selected: Partial<T> = {}
  for (const field of keys) {
    if (Object.hasOwn(value, field)) selected[field] = value[field]
  }
  return selected
}

export function rememberToolSession() {
  const state = useAppStore.getState()
  const snapshot = state.routeDefaultsSnapshot
  try {
    if (!snapshot) return sessionStorage.removeItem(key)
    sessionStorage.setItem(
      key,
      JSON.stringify({
        toolId: snapshot.toolId,
        canvas: pick(state.canvas, snapshot.canvasKeys),
        export: pick(state.export, snapshot.exportKeys),
        codeLanguage: snapshot.codeLanguageOverridden ? state.codeLanguage : undefined,
      }),
    )
  } catch {
    // 禁用标签页存储时保留原来的本地草稿行为。
  }
}

export function restoreToolSession() {
  const state = useAppStore.getState()
  const snapshot = state.routeDefaultsSnapshot
  try {
    const text = sessionStorage.getItem(key)
    sessionStorage.removeItem(key)
    if (!snapshot || !text) return
    const saved = JSON.parse(text)
    if (saved?.toolId !== snapshot.toolId || !saved.canvas || !saved.export) return
    useAppStore.setState({
      canvas: { ...state.canvas, ...pick(saved.canvas, snapshot.canvasKeys) },
      export: { ...state.export, ...pick(saved.export, snapshot.exportKeys) },
      ...(snapshot.codeLanguageOverridden && typeof saved.codeLanguage === 'string'
        ? { codeLanguage: saved.codeLanguage }
        : {}),
    })
  } catch {
    // 标签页记录不可用时使用工具推荐设置。
  }
}

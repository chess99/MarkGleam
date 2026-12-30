import { beforeEach, describe, expect, it } from 'vitest'
import { pricingUrlWithReturn, readReturnPath, safeReturnPath, saveReturnPath } from '../config/pricing'
import { defaultDocumentState, useAppStore } from '../store'
import { getRouteDefaults } from './toolDefaults'
import { rememberToolSession, restoreToolSession } from './toolSession'

describe('结账后返回编辑器', () => {
  beforeEach(() => {
    sessionStorage.clear()
    useAppStore.setState({ ...defaultDocumentState, routeDefaultsSnapshot: null })
  })

  it('只允许三语工具目录中的回跳地址，不使用外部地址或非编辑器路径', () => {
    expect(safeReturnPath('/ja/markdown-to-pdf')).toBe('/ja/markdown-to-pdf/')
    expect(pricingUrlWithReturn('en', '/en/')).toBe('/en/pricing/')
    saveReturnPath('?returnTo=%2Fen%2Fmarkdown-to-pdf%2F')
    expect(readReturnPath('en')).toBe('/en/markdown-to-pdf/')
    for (const path of [
      '/pricing/',
      '/settings/',
      '/api/access',
      '//example.invalid',
      '/\\example.invalid',
      '/?x',
    ]) {
      expect(safeReturnPath(path)).toBeUndefined()
      saveReturnPath('?returnTo=' + encodeURIComponent(path))
      expect(readReturnPath('en')).toBe('/en/')
    }
  })

  it('恢复专用页的画布和 PDF 设置，保留首页偏好且不复制正文', () => {
    const state = useAppStore.getState()
    const defaults = getRouteDefaults({ exportFormat: 'pdf', canvasPreset: 'a4' })
    state.updateCanvas({ width: 1200 })
    state.setToolId('markdown-to-pdf')
    state.applyRouteDefaults(defaults)
    state.setMarkdown('Private draft')
    state.updateCanvas({ width: 998 })
    state.updateExport({ pdfSize: 'letter', format: 'png' })
    rememberToolSession()
    expect(JSON.stringify(sessionStorage)).not.toContain('Private draft')
    state.applyRouteDefaults(defaults)
    restoreToolSession()
    expect(useAppStore.getState()).toMatchObject({
      canvas: { width: 998 },
      export: { pdfSize: 'letter', format: 'png' },
    })
    state.applyRouteDefaults()
    expect(useAppStore.getState().canvas.width).toBe(1200)
    expect(sessionStorage.length).toBe(0)
  })
})

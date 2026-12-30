import { expect, it } from 'vitest'
import { useAppStore } from '../store'
import { initializeTool } from './initializeTool'

it('在渲染前恢复目标工具、语言和上次输入，不覆盖其他工具的草稿', () => {
  const state = useAppStore.getState()
  state.setMarkdown('# Keep my document')
  state.setToolId('code-to-image')
  state.setMarkdown('let custom = 1')
  state.setToolId('visual-workspace')
  const page = initializeTool('/ja/code-to-image/')
  expect(page?.locale).toBe('ja')
  expect(useAppStore.getState()).toMatchObject({
    inputKind: 'code',
    locale: 'ja',
    markdown: 'let custom = 1',
    drafts: { markdown: '# Keep my document' },
  })
  initializeTool('/en/markdown-to-pdf/')
  expect(useAppStore.getState()).toMatchObject({
    inputKind: 'markdown',
    locale: 'en',
    markdown: '# Keep my document',
    export: { format: 'pdf' },
    canvas: { preset: 'a4' },
  })
})

import { render, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CodePreview } from './CodePreview'
import { FormulaPreview } from './FormulaPreview'
import { MermaidBlock } from './MermaidBlock'
import { waitForRenderReady } from '../lib/export'

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: async (_id: string, chart: string) => ({
      svg: `<svg><text>${chart}</text></svg>`,
    }),
  },
}))

it('keeps rendered code and formulas on screen between edits', async () => {
  const preview = (value: string) => (
    <>
      <FormulaPreview formula={value} />
      <CodePreview language="typescript" code={`const x = ${value}`} />
    </>
  )
  const { container, rerender } = render(preview('1'))
  await waitFor(() => expect(container.querySelectorAll('[data-render-state="ready"]')).toHaveLength(2))
  rerender(preview('2'))
  expect(container.querySelector('.katex')).toHaveTextContent('2')
  expect(container.querySelector('.hljs')).toHaveTextContent('const x = 2')
  expect(container.querySelector('[data-render-state="loading"]')).toBeNull()
})

it('preserves the last diagram while updating but exports only the new diagram', async () => {
  const { container, rerender } = render(<MermaidBlock chart="First" />)
  await waitFor(() => expect(container.querySelector('svg')).toHaveTextContent('First'))
  rerender(<MermaidBlock chart="Second" />)
  expect(container.querySelector('[data-mermaid-state="loading"] svg')).toHaveTextContent('First')
  await waitForRenderReady(container)
  expect(container.querySelector('[data-mermaid-state="ready"] svg')).toHaveTextContent('Second')
})

it('rejects a timed-out diagram instead of exporting its previous contents', async () => {
  const surface = document.createElement('div')
  surface.innerHTML = '<div data-mermaid-state="loading"><svg /></div>'
  vi.useFakeTimers()
  try {
    const result = expect(waitForRenderReady(surface)).rejects.toThrow('still rendering')
    await vi.advanceTimersByTimeAsync(8100)
    await result
  } finally {
    vi.useRealTimers()
  }
})

it('does not export a loading placeholder or a failed formula', async () => {
  const surface = document.createElement('div')
  surface.innerHTML = '<div data-render-state="error"></div>'
  await expect(waitForRenderReady(surface)).rejects.toThrow('not ready')
  surface.innerHTML = '<div data-render-state="loading"></div>'
  vi.useFakeTimers()
  try {
    const result = expect(waitForRenderReady(surface)).rejects.toThrow('not ready')
    await vi.advanceTimersByTimeAsync(8100)
    await result
  } finally {
    vi.useRealTimers()
  }
})

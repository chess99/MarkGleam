import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Modal } from './Modal'

it('keeps the underlying page inactive until all dialogs close', () => {
  const outer = vi.fn()
  const inner = vi.fn()
  const root = document.createElement('main')
  root.id = 'root'
  document.body.append(root)
  const layout = (confirm: boolean) => (
    <Modal title="Presets" onClose={outer}>
      <button>Manage</button>
      {confirm && <Modal title="Replace" onClose={inner}>Are you sure?</Modal>}
    </Modal>
  )
  const { rerender, unmount } = render(layout(false), { container: root })
  expect(root.inert).toBe(true)
  rerender(layout(true))
  expect(screen.getByRole('dialog', { name: 'Presets' }).inert).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(inner).toHaveBeenCalledOnce()
  expect(outer).not.toHaveBeenCalled()
  rerender(layout(false))
  expect(screen.getByRole('dialog', { name: 'Presets' }).inert).toBe(false)
  rerender(layout(true))
  unmount()
  expect(root.inert).toBe(false)
})

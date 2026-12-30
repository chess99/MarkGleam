import { expect, test } from '@playwright/test'

test('keeps inspector scroll positions independent and waits for a valid canvas width', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const tabs = page.locator('.inspector-tabs').getByRole('tab')
  const panel = page.locator('.inspector-scroll')
  await panel.evaluate((node) => { node.scrollTop = 220 })
  await tabs.nth(1).click()
  await expect(panel).toHaveJSProperty('scrollTop', 0)
  await tabs.nth(1).press('ArrowLeft')
  await expect(tabs.first()).toBeFocused()
  await expect(panel).toHaveJSProperty('scrollTop', 220)
  await tabs.nth(1).click()

  const width = panel.getByRole('spinbutton', { name: '宽度' })
  const surface = page.getByTestId('export-surface')
  const original = await width.inputValue()
  await width.fill('')
  await expect(surface).toHaveCSS('width', original + 'px')
  await width.fill('12')
  await expect(surface).toHaveCSS('width', original + 'px')
  await width.press('Enter')
  await expect(width).toHaveValue(original)
  await width.fill('1280')
  await expect(surface).toHaveCSS('width', '1280px')
})

test('restores a mobile preview at its final size on the first frame', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 744 })
  await page.goto('/')
  const panes = page.locator('.mobile-pane-switcher button')
  await panes.first().click()
  await page.locator('.mobile-markdown-editor').fill('## Preview\n\n'.repeat(32))
  await panes.nth(1).click()
  const scroll = page.locator('.preview-container')
  await expect.poll(() => scroll.evaluate((node) => node.scrollHeight)).toBeGreaterThan(800)
  await scroll.evaluate((node) => { node.scrollTop = 180 })
  await panes.nth(2).click()
  await expect(page.locator('.preview-pane')).toBeHidden()

  const frames = await panes.nth(1).evaluate(async (button) => {
    const scroll = document.querySelector('.preview-container')!
    const canvas = document.querySelector('.preview-spacer')!
    const frames = []
    if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a pane switch button')
    button.click()
    for (let index = 0; index < 4; index++) {
      await new Promise(requestAnimationFrame)
      const { width, height } = canvas.getBoundingClientRect()
      frames.push({ width, height, top: scroll.scrollTop })
    }
    return frames
  })
  expect(frames[0].height).toBeGreaterThan(0)
  expect(frames[0].top).toBe(180)
  for (const frame of frames) expect(frame).toEqual(frames[0])
})

test('anchors the export action and format list across short and long settings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 740 })
  await page.goto('/')
  await page.locator('.top-export').click()
  const dialog = page.getByRole('dialog')
  await dialog.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished))
  })
  const positions = () => dialog.evaluate((node) => {
    const action = node.querySelector('.export-now')!.getBoundingClientRect()
    const formats = node.querySelector('.export-format-list')!.getBoundingClientRect()
    return [action.x, action.y, formats.x, formats.y]
  })
  const initial = await positions()
  for (const format of ['pdf', 'jpeg', 'print', 'split-zip']) {
    await dialog.locator(`button[data-format="${format}"]`).click()
    const next = await positions()
    next.forEach((value, index) => expect(Math.abs(value - initial[index])).toBeLessThan(2))
  }
})

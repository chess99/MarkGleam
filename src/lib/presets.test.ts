import { it, expect } from 'vitest'
import { capturePreset, presetSchema } from './presets'
import { defaultDocumentState } from '../store'

it('restricts style exchange to versioned local visual settings', async () => {
  const sample = await capturePreset('Studio', {
    ...defaultDocumentState,
    signature: { style: 'camera', tone: 'solid', custom: true, name: 'Test' },
    customCss: 'p {}',
  })
  expect(sample).not.toHaveProperty('customCss')
  expect(sample).not.toHaveProperty('markdown')
  expect(sample.export).not.toHaveProperty('filename')
  expect(presetSchema.safeParse({ ...sample, version: 2 }).success).toBe(false)
  expect(
    presetSchema.safeParse({ ...sample, canvas: { ...sample.canvas, width: 100000 } }).success,
  ).toBe(false)
  expect(
    presetSchema.safeParse({
      ...sample,
      signature: { ...sample.signature, avatar: 'https://example.com/user' },
    }).success,
  ).toBe(false)
  expect(presetSchema.safeParse({ ...sample, themeId: 'unknown' }).success).toBe(false)
})

it('keeps hidden backgrounds and inactive personal details out of shared files', async () => {
  for (const option of [{ transparent: true }, { gradient: 0 }]) {
    const preset = await capturePreset('Public', {
      ...defaultDocumentState,
      canvas: { ...defaultDocumentState.canvas, backgroundAssetId: 'hidden-image', ...option },
      signature: { style: 'minimal', tone: 'solid', custom: true, name: 'Studio', tagline: 'private' },
    })
    expect(preset.background).toBeUndefined()
    expect(preset.signature.name).toBe('Studio')
    expect(JSON.stringify(preset)).not.toMatch(/private|hidden-image/)
  }
})

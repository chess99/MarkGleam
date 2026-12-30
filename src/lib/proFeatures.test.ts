import { describe, expect, it } from 'vitest'
import { getTheme } from '../data/themes'
import { defaultCanvas, defaultExport, defaultSignature } from '../store'
import { defaultBackgroundEffect } from './backgroundFade'
import { getConfiguredProFeatures, resolveEffectiveStyle } from './proFeatures'

describe('proFeatures', () => {
  it('detects configured PRO features accurately and scopes pdfBrand to PDF format', () => {
    expect(
      getConfiguredProFeatures({
        themeId: 'paper',
        canvas: { ...defaultCanvas },
        signature: { ...defaultSignature },
        export: { ...defaultExport, removeWatermark: true },
      }),
    ).toEqual([])

    expect(
      getConfiguredProFeatures(
        {
          themeId: 'editorial',
          canvas: {
            ...defaultCanvas,
            gradient: 2,
            backgroundAssetId: 'bg-1',
            backgroundEffect: { ...defaultBackgroundEffect, mode: 'feather' },
          },
          signature: { style: 'minimal', tone: 'subtle', custom: true, name: 'Studio' },
          export: { ...defaultExport, format: 'png', pdfCover: true },
        },
        { format: 'png' },
      ),
    ).toEqual(['theme', 'gradient', 'backgroundEffect', 'signature'])

    expect(
      getConfiguredProFeatures({
        themeId: 'paper',
        canvas: { ...defaultCanvas, backdropFrame: true },
        signature: { ...defaultSignature },
        export: { ...defaultExport },
      }),
    ).toEqual(['gradient'])

    expect(
      getConfiguredProFeatures({
        themeId: 'paper',
        canvas: { ...defaultCanvas, grain: 'film' },
        signature: { ...defaultSignature },
        export: { ...defaultExport },
      }),
    ).toEqual(['gradient'])

    expect(
      getConfiguredProFeatures(
        {
          themeId: 'editorial',
          canvas: { ...defaultCanvas, transparent: true, gradient: 2 },
          signature: { style: 'minimal', tone: 'subtle', custom: true, name: '   ' },
          export: { ...defaultExport, format: 'pdf', pdfCover: true },
        },
        { format: 'pdf' },
      ),
    ).toEqual(['theme', 'pdfBrand'])
  })

  it('only charges for header and print effects that reach the file', () => {
    const state = {
      themeId: 'paper' as const,
      canvas: defaultCanvas,
      signature: defaultSignature,
      export: { ...defaultExport, format: 'pdf' as const, pdfHeaderStyle: 'band' as const },
    }
    expect(getConfiguredProFeatures(state)).toEqual([])
    state.export.pdfHeader = 'Studio'
    expect(getConfiguredProFeatures(state)).toEqual(['pdfBrand'])
    const styled = { ...state, canvas: { ...defaultCanvas, gradient: 0, backdropFrame: true } }
    expect(getConfiguredProFeatures(styled, { format: 'print', preservePrintBackground: false })).toEqual([])
    expect(getConfiguredProFeatures(styled, { format: 'print', preservePrintBackground: true })).toEqual(['gradient'])
  })

  it('resolves non-destructive fallback when free preview is suppressed', () => {
    const noirSurface = getTheme('noir').surface
    const state = {
      themeId: 'noir' as const,
      freeThemeId: 'forest' as const,
      freeRemoveWatermark: true,
      proPreviewSuppressed: true,
      canvas: {
        ...defaultCanvas,
        backgroundColor: noirSurface,
        gradient: 3,
      },
      signature: {
        style: 'minimal' as const,
        tone: 'subtle' as const,
        custom: true,
        name: 'Noir Studio',
      },
      export: { ...defaultExport, removeWatermark: false },
    }

    const freeEffective = resolveEffectiveStyle(state, false)
    expect(freeEffective).toMatchObject({
      allowPro: false,
      themeId: 'forest',
      gradient: undefined,
      customSignature: false,
      hideSignature: true,
    })
    expect(freeEffective.backgroundColor).not.toBe(noirSurface)

    const previewEffective = resolveEffectiveStyle(
      { ...state, proPreviewSuppressed: false },
      false,
    )
    expect(previewEffective).toMatchObject({
      allowPro: true,
      themeId: 'noir',
      gradient: 3,
      customSignature: true,
      hideSignature: false,
    })

    const proEffective = resolveEffectiveStyle(state, true)
    expect(proEffective).toMatchObject({
      allowPro: true,
      themeId: 'noir',
      gradient: 3,
      customSignature: true,
      hideSignature: false,
    })
  })

  it('keeps free watermark-free toggle active for both free and PRO users', () => {
    const effective = resolveEffectiveStyle(
      {
        themeId: 'paper',
        freeThemeId: 'paper',
        freeRemoveWatermark: true,
        proPreviewSuppressed: false,
        canvas: { ...defaultCanvas },
        signature: { ...defaultSignature },
        export: { ...defaultExport, removeWatermark: true },
      },
      false,
    )
    expect(effective.hideSignature).toBe(true)
    expect(effective.customSignature).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { defaultCanvas } from '../store'
import {
  computeAlphaFactor,
  defaultBackgroundEffect,
  hasProBackgroundEffect,
} from './backgroundFade'

describe('backgroundFade', () => {
  it('computes uniform overall opacity', () => {
    const cfg = { ...defaultBackgroundEffect, mode: 'overall' as const, opacity: 40 }
    expect(computeAlphaFactor(0.1, 0.2, cfg)).toBeCloseTo(0.4)
    expect(computeAlphaFactor(0.9, 0.8, cfg)).toBeCloseTo(0.4)
  })

  it('computes linear, radial, and sector gradient fades with reverse support', () => {
    const linear = {
      ...defaultBackgroundEffect,
      mode: 'gradient' as const,
      gradientType: 'linear' as const,
      angle: 0,
      fadeStart: 10,
      fadeEnd: 90,
      minOpacity: 0,
      reverse: false,
    }
    expect(computeAlphaFactor(0.05, 0.5, linear)).toBeGreaterThan(0.95)
    expect(computeAlphaFactor(0.95, 0.5, linear)).toBeLessThan(0.05)

    const reversed = { ...linear, reverse: true }
    expect(computeAlphaFactor(0.05, 0.5, reversed)).toBeLessThan(0.05)
    expect(computeAlphaFactor(0.95, 0.5, reversed)).toBeGreaterThan(0.95)

    const radial = {
      ...defaultBackgroundEffect,
      mode: 'gradient' as const,
      gradientType: 'radial' as const,
      centerX: 50,
      centerY: 50,
      minOpacity: 10,
      reverse: false,
    }
    expect(computeAlphaFactor(0.5, 0.5, radial)).toBeGreaterThan(0.95)
    expect(computeAlphaFactor(0.01, 0.01, radial)).toBeCloseTo(0.1, 1)

    const sector = {
      ...defaultBackgroundEffect,
      mode: 'gradient' as const,
      gradientType: 'sector' as const,
      sectorDirection: 'around' as const,
      angle: 0,
      minOpacity: 0,
    }
    expect(computeAlphaFactor(0.9, 0.55, sector)).toBeGreaterThan(0.9)
    expect(computeAlphaFactor(0.9, 0.45, sector)).toBeLessThan(0.1)
  })

  it('computes rectangle edge feather and ellipse focus feather', () => {
    const rectAll = {
      ...defaultBackgroundEffect,
      mode: 'feather' as const,
      featherShape: 'rect' as const,
      featherEdges: 'all' as const,
      featherWidth: 25,
      edgeOpacity: 0,
      reverse: false,
    }
    expect(computeAlphaFactor(0.5, 0.5, rectAll)).toBeCloseTo(1)
    expect(computeAlphaFactor(0, 0.5, rectAll)).toBeCloseTo(0)

    const leftOnly = { ...rectAll, featherEdges: 'left' as const }
    expect(computeAlphaFactor(0.99, 0.5, leftOnly)).toBeCloseTo(1)
    expect(computeAlphaFactor(0, 0.5, leftOnly)).toBeCloseTo(0)

    const ellipseRev = {
      ...defaultBackgroundEffect,
      mode: 'feather' as const,
      featherShape: 'ellipse' as const,
      featherWidth: 30,
      edgeOpacity: 0,
      reverse: true,
    }
    expect(computeAlphaFactor(0.5, 0.5, ellipseRev)).toBeCloseTo(0)
    expect(computeAlphaFactor(0.01, 0.01, ellipseRev)).toBeCloseTo(1)
  })

  it('computes local region fade and invert flag', () => {
    const local = {
      ...defaultBackgroundEffect,
      mode: 'local' as const,
      localShape: 'rect' as const,
      localX: 50,
      localY: 50,
      localW: 40,
      localH: 40,
      localFeather: 2,
      localOpacity: 10,
      localInvert: false,
    }
    expect(computeAlphaFactor(0.5, 0.5, local)).toBeCloseTo(0.1)
    expect(computeAlphaFactor(0.05, 0.05, local)).toBeCloseTo(1)

    const inverted = { ...local, localInvert: true }
    expect(computeAlphaFactor(0.5, 0.5, inverted)).toBeCloseTo(1)
    expect(computeAlphaFactor(0.05, 0.05, inverted)).toBeCloseTo(0.1)
  })

  it('detects PRO background fade modes only when an image is visible', () => {
    expect(hasProBackgroundEffect({ ...defaultCanvas })).toBe(false)
    expect(
      hasProBackgroundEffect({
        ...defaultCanvas,
        backgroundAssetId: 'img-1',
        backgroundEffect: { ...defaultBackgroundEffect, mode: 'overall' },
      }),
    ).toBe(false)
    expect(
      hasProBackgroundEffect({
        ...defaultCanvas,
        backgroundAssetId: 'img-1',
        backgroundEffect: { ...defaultBackgroundEffect, mode: 'gradient' },
      }),
    ).toBe(true)
    expect(
      hasProBackgroundEffect({
        ...defaultCanvas,
        transparent: true,
        backgroundAssetId: 'img-1',
        backgroundEffect: { ...defaultBackgroundEffect, mode: 'feather' },
      }),
    ).toBe(false)
  })
})

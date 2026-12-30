import { getTheme, isCreatorTheme } from '../data/themes'
import { hasProBackgroundEffect } from './backgroundFade'
import { emptyPersonalSignature } from './signature'
import type {
  CanvasConfig,
  DocumentState,
  ExportConfig,
  ExportFormat,
  Locale,
  SignatureConfig,
  ThemeId,
} from '../types'

export type ProFeatureId =
  | 'theme'
  | 'gradient'
  | 'backgroundEffect'
  | 'signature'
  | 'pdfBrand'

export function getConfiguredProFeatures(
  state: Pick<DocumentState, 'themeId' | 'canvas' | 'signature' | 'export'>,
  options?: { format?: ExportFormat; ignoreFormat?: boolean; preservePrintBackground?: boolean },
): ProFeatureId[] {
  const features: ProFeatureId[] = []
  const activeFormat = options?.format ?? state.export.format
  const includeBackground = activeFormat !== 'print' || options?.preservePrintBackground !== false
  if (isCreatorTheme(state.themeId)) features.push('theme')
  if (
    includeBackground && !state.canvas.transparent &&
    (state.canvas.gradient !== undefined ||
      Boolean(state.canvas.backdropFrame) ||
      Boolean(state.canvas.grain && state.canvas.grain !== 'none'))
  ) {
    features.push('gradient')
  }
  if (includeBackground && hasProBackgroundEffect(state.canvas)) {
    features.push('backgroundEffect')
  }
  if (
    state.signature.custom &&
    !state.export.removeWatermark &&
    !emptyPersonalSignature(state.signature)
  ) {
    features.push('signature')
  }
  if (
    (options?.ignoreFormat || activeFormat === 'pdf') &&
    (state.export.pdfCover ||
      (state.export.pdfHeader.trim() &&
        state.export.pdfHeaderStyle && state.export.pdfHeaderStyle !== 'line'))
  ) {
    features.push('pdfBrand')
  }
  return features
}

export function resolveEffectiveStyle(
  state: {
    themeId: ThemeId
    freeThemeId: ThemeId
    freeRemoveWatermark: boolean
    proPreviewSuppressed: boolean
    canvas: CanvasConfig
    signature: SignatureConfig
    export: ExportConfig
  },
  pro: boolean,
) {
  const allowPro = pro || !state.proPreviewSuppressed
  const fallbackTheme = isCreatorTheme(state.freeThemeId)
    ? 'paper'
    : state.freeThemeId
  const themeId = allowPro
    ? state.themeId
    : isCreatorTheme(state.themeId)
      ? fallbackTheme
      : state.themeId
  const backgroundColor =
    !allowPro &&
    isCreatorTheme(state.themeId) &&
    state.canvas.backgroundColor === getTheme(state.themeId).surface
      ? getTheme(themeId).surface
      : state.canvas.backgroundColor
  const gradient = allowPro ? state.canvas.gradient : undefined
  const backdropFrame = allowPro ? Boolean(state.canvas.backdropFrame) : false
  const grain = allowPro ? (state.canvas.grain ?? 'none') : 'none'
  const backgroundEffect = state.canvas.backgroundEffect
    ? allowPro
      ? state.canvas.backgroundEffect
      : { ...state.canvas.backgroundEffect, mode: 'overall' as const }
    : undefined

  let hideSignature: boolean
  let customSignature: boolean
  if (state.export.removeWatermark) {
    hideSignature = true
    customSignature = false
  } else if (state.signature.custom) {
    if (allowPro) {
      customSignature = true
      hideSignature = emptyPersonalSignature(state.signature)
    } else {
      customSignature = false
      hideSignature = state.freeRemoveWatermark
    }
  } else {
    customSignature = false
    hideSignature = false
  }

  return {
    allowPro,
    themeId,
    backgroundColor,
    gradient,
    gradientAngle: state.canvas.gradientAngle,
    gradientStrength: state.canvas.gradientStrength,
    backdropFrame,
    grain,
    backgroundEffect,
    hideSignature,
    customSignature,
  }
}

const featureLabels: Record<ProFeatureId, Record<Locale, string>> = {
  theme: {
    'zh-CN': '创作者主题',
    en: 'Creator theme',
    ja: '限定テーマ',
  },
  gradient: {
    'zh-CN': '光影与装裱背景',
    en: 'Backdrop & framing',
    ja: '背景・カード装丁',
  },
  backgroundEffect: {
    'zh-CN': '背景图渐隐精修',
    en: 'Background fade',
    ja: '背景フェード加工',
  },
  signature: {
    'zh-CN': '个人品牌署名',
    en: 'Custom signature',
    ja: 'カスタム署名',
  },
  pdfBrand: {
    'zh-CN': 'PDF 品牌封面与页眉',
    en: 'PDF cover & header',
    ja: 'PDF 表紙・ヘッダー',
  },
}

export const getProFeatureLabel = (id: ProFeatureId, locale: Locale) =>
  featureLabels[id][locale]

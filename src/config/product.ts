export const PRODUCT = {
  name: 'MarkGleam',
  domain: 'markgleam.com',
  origin: 'https://markgleam.com',
  tagline: {
    'zh-CN': '把结构化内容做成可分享的视觉作品。',
    en: 'Structured content to share-ready visuals.',
    ja: '構造化コンテンツを共有しやすいビジュアルに。',
  },
  signatureTagline: {
    'zh-CN': '把内容做成作品',
    en: 'Content, made visible.',
    ja: 'コンテンツを作品に',
  },
} as const

/**
 * The public build keeps edition boundaries explicit. Future account-backed
 * plans can replace this capability object without scattering pricing checks
 * through export code.
 */
export const PUBLIC_CAPABILITIES = {
  exportSignature: 'required-by-default',
  customExportBrand: false,
  cleanExport: 'account-membership',
} as const

export const requiresExportSignature = (removeWatermark = false) =>
  PUBLIC_CAPABILITIES.exportSignature === 'required-by-default' &&
  !removeWatermark

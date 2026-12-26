import product from '../../saas/src/product.json'

export const PRODUCT = {
  name: product.brand,
  supportEmail: product.supportEmail,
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

export const requiresExportSignature = (removeWatermark = false) => !removeWatermark

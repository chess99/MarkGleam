import type { Locale } from '../types'

export const localize = (locale: Locale) => (zh: string, en: string, ja: string) =>
  locale === 'zh-CN' ? zh : locale === 'ja' ? ja : en

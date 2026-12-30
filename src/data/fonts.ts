import type { FontPresetId, Locale } from '../types'

export interface FontPreset {
  id: FontPresetId
  name: Record<Locale, string>
  headingFont?: string
  bodyFont?: string
  headingWeight?: number
}

export const fontPresets: FontPreset[] = [
  {
    id: 'theme',
    name: {
      'zh-CN': '跟随主题',
      en: 'Theme default',
      ja: 'テーマ標準',
    },
  },
  {
    id: 'editorial-serif',
    name: {
      'zh-CN': '典雅衬线',
      en: 'Editorial serif',
      ja: '明朝・セリフ',
    },
    headingFont:
      '"Iowan Old Style", "Songti SC", "Noto Serif CJK SC", "Yu Mincho", Georgia, serif',
    bodyFont:
      '"PingFang SC", "Hiragino Sans", "Inter", "Noto Sans CJK SC", system-ui, sans-serif',
  },
  {
    id: 'modern-sans',
    name: {
      'zh-CN': '现代黑体',
      en: 'Modern sans',
      ja: 'モダンゴシック',
    },
    headingFont:
      '"Inter", "SF Pro Display", "PingFang SC", "Hiragino Sans", system-ui, sans-serif',
    bodyFont:
      '"Inter", "SF Pro Text", "PingFang SC", "Hiragino Sans", system-ui, sans-serif',
  },
  {
    id: 'swiss-grotesk',
    name: {
      'zh-CN': '瑞士构成',
      en: 'Swiss grotesk',
      ja: 'スイスゴシック',
    },
    headingFont:
      '"Helvetica Neue", Helvetica, Arial, "PingFang SC", "Yu Gothic", sans-serif',
    bodyFont:
      '"Helvetica Neue", Helvetica, Arial, "PingFang SC", "Yu Gothic", sans-serif',
    headingWeight: 800,
  },
  {
    id: 'humanist-sans',
    name: {
      'zh-CN': '人文圆体',
      en: 'Humanist',
      ja: 'ヒューマニスト',
    },
    headingFont:
      '"Avenir Next", "Optima", "Hiragino Maru Gothic ProN", "PingFang SC", sans-serif',
    bodyFont:
      '"Avenir Next", "PingFang SC", "Hiragino Sans", system-ui, sans-serif',
  },
  {
    id: 'literary-kai',
    name: {
      'zh-CN': '书卷楷韵',
      en: 'Literary brush',
      ja: '楷書・明朝',
    },
    headingFont:
      '"Kaiti SC", "STKaiti", "BiauKai", "Yu Mincho", Georgia, serif',
    bodyFont:
      '"Iowan Old Style", "Songti SC", "Yu Mincho", Georgia, serif',
  },
  {
    id: 'mono-tech',
    name: {
      'zh-CN': '极客等宽',
      en: 'Tech mono',
      ja: '等幅モノ',
    },
    headingFont:
      '"JetBrains Mono", "SFMono-Regular", "Cascadia Code", "PingFang SC", monospace',
    bodyFont:
      '"JetBrains Mono", "SFMono-Regular", "Cascadia Code", "PingFang SC", monospace',
  },
  {
    id: 'display-cover',
    name: {
      'zh-CN': '封面标题',
      en: 'Cover display',
      ja: 'カバー見出し',
    },
    headingFont:
      '"Avenir Next", "Helvetica Neue", "PingFang SC", "Hiragino Sans", sans-serif',
    bodyFont:
      '"PingFang SC", "Hiragino Sans", "Inter", system-ui, sans-serif',
    headingWeight: 900,
  },
]

export const getFontPreset = (id?: FontPresetId) =>
  fontPresets.find((preset) => preset.id === id) ?? fontPresets[0]

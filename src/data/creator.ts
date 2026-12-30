import type { ThemeConfig } from '../types'

const serif =
  '"Iowan Old Style", "Songti SC", "Noto Serif CJK SC", "Yu Mincho", Georgia, serif'
const sans =
  '"Inter", "SF Pro Text", "PingFang SC", "Hiragino Sans", "Yu Gothic", system-ui, sans-serif'
const swiss =
  '"Helvetica Neue", Helvetica, Arial, "PingFang SC", "Yu Gothic", sans-serif'
const mono =
  '"JetBrains Mono", "SFMono-Regular", Consolas, "PingFang SC", monospace'

export const creatorThemes: ThemeConfig[] = [
  {
    id: 'editorial',
    name: { 'zh-CN': '报刊社论', en: 'Editorial', ja: '社説' },
    surface: '#fbf9f4',
    text: '#1a1816',
    muted: '#6b6258',
    accent: '#9b2226',
    accentSoft: '#f2eae2',
    border: '#d8cebf',
    codeBackground: '#211d1b',
    headingFont: serif,
    bodyFont: serif,
    preview: ['#fbf9f4', '#9b2226', '#1a1816'],
  },
  {
    id: 'window',
    name: { 'zh-CN': '极简工作窗', en: 'Studio', ja: 'スタジオ' },
    surface: '#17191d',
    text: '#f1f3f6',
    muted: '#8f98a6',
    accent: '#7ea8ff',
    accentSoft: '#22262e',
    border: '#2e3440',
    codeBackground: '#101216',
    headingFont: sans,
    bodyFont: sans,
    preview: ['#17191d', '#7ea8ff', '#8f98a6'],
  },
  {
    id: 'journal',
    name: { 'zh-CN': '建筑手账', en: 'Notebook', ja: '建築手帳' },
    surface: '#fbf8ee',
    text: '#232d25',
    muted: '#626e60',
    accent: '#4a6b4e',
    accentSoft: '#eef2e4',
    border: '#cfd5c0',
    codeBackground: '#1f2921',
    headingFont: serif,
    bodyFont: sans,
    preview: ['#fbf8ee', '#4a6b4e', '#cfd5c0'],
  },
  {
    id: 'glacier',
    name: { 'zh-CN': '画廊展签', en: 'Gallery', ja: 'ギャラリー' },
    surface: '#f7f7f4',
    text: '#181c20',
    muted: '#646b73',
    accent: '#284b6e',
    accentSoft: '#eceef0',
    border: '#d7d9dc',
    codeBackground: '#171d24',
    headingFont: sans,
    bodyFont: sans,
    preview: ['#f7f7f4', '#284b6e', '#d7d9dc'],
  },
  {
    id: 'noir',
    name: { 'zh-CN': '暗室典藏', en: 'Darkroom', ja: 'ダークルーム' },
    surface: '#121211',
    text: '#f2efe9',
    muted: '#9c968b',
    accent: '#c9a978',
    accentSoft: '#1f1d1a',
    border: '#302c25',
    codeBackground: '#0b0b0a',
    headingFont: serif,
    bodyFont: sans,
    preview: ['#121211', '#c9a978', '#f2efe9'],
  },
  {
    id: 'blueprint',
    name: { 'zh-CN': '工程蓝图', en: 'Blueprint', ja: '青写真' },
    surface: '#0e2a45',
    text: '#ecf5fc',
    muted: '#9ac0de',
    accent: '#67c8ed',
    accentSoft: '#163858',
    border: '#2f5b82',
    codeBackground: '#091e33',
    headingFont: mono,
    bodyFont: mono,
    preview: ['#0e2a45', '#67c8ed', '#9ac0de'],
  },
  {
    id: 'poster',
    name: { 'zh-CN': '瑞士构成', en: 'Swiss Print', ja: 'スイス構成' },
    surface: '#f4f1ea',
    text: '#141414',
    muted: '#5a5750',
    accent: '#d6331a',
    accentSoft: '#e8e3d8',
    border: '#cfc9bc',
    codeBackground: '#191816',
    headingFont: swiss,
    bodyFont: swiss,
    preview: ['#f4f1ea', '#141414', '#d6331a'],
  },
  {
    id: 'sakura',
    name: { 'zh-CN': '和纸信笺', en: 'Kyoto Washi', ja: '和紙便箋' },
    surface: '#faf5ec',
    text: '#29231f',
    muted: '#786b61',
    accent: '#a83e4c',
    accentSoft: '#f3e8e2',
    border: '#dfd2c3',
    codeBackground: '#261f1c',
    headingFont: serif,
    bodyFont: serif,
    preview: ['#faf5ec', '#a83e4c', '#c8b5a0'],
  },
]

// 12 atmospheric mesh backdrops: base angled linear gradient + multi-point radial blooms.
export const gradients = [
  ['Linen', '#ede4d8', '#f8f2ea', '#d6c1ad'],
  ['Sage', '#b7c7b0', '#e6ecde', '#7c967f'],
  ['Mist', '#b8cbd8', '#e8eef2', '#829eb5'],
  ['Terracotta', '#c97b63', '#f0cfc0', '#915043'],
  ['Velvet', '#3a2d4f', '#826b96', '#211b2f'],
  ['Champagne', '#d8c3a5', '#f4ece1', '#b4946e'],
  ['Graphite', '#23272e', '#4c5461', '#14171c'],
  ['Lagoon', '#2e7d82', '#9ec9c4', '#224b60'],
  ['Saffron', '#d9a441', '#f6e4b8', '#b86832'],
  ['Porcelain', '#cdd4dc', '#f0f2f5', '#9da9b8'],
  ['Cobalt', '#1d3c78', '#5c84c2', '#122245'],
  ['Ember', '#5c1f24', '#bd5d47', '#2c1419'],
] as const

export function gradient(index: number, angle = 135) {
  const colors = gradients[index]
  if (!colors) return undefined
  const [, c1, c2, c3] = colors
  const shift = ((angle % 360) + 360) % 360
  const x1 = Math.round(50 + Math.cos((shift * Math.PI) / 180) * 42)
  const y1 = Math.round(50 + Math.sin((shift * Math.PI) / 180) * 42)
  const x2 = Math.round(50 + Math.cos(((shift + 145) * Math.PI) / 180) * 44)
  const y2 = Math.round(50 + Math.sin(((shift + 145) * Math.PI) / 180) * 44)
  return [
    `radial-gradient(ellipse 72% 68% at ${x1}% ${y1}%, ${c2} 0%, transparent 72%)`,
    `radial-gradient(ellipse 68% 64% at ${x2}% ${y2}%, ${c3} 0%, transparent 74%)`,
    `linear-gradient(${shift}deg, ${c1} 0%, ${c2} 52%, ${c3} 100%)`,
  ].join(', ')
}

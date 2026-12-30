import { creatorThemes } from './creator'
import type { ThemeConfig, ThemeId } from '../types'

const editorialSerif =
  '"Iowan Old Style", "Songti SC", "Noto Serif CJK SC", "Yu Mincho", Georgia, serif'
const modernSans =
  '"PingFang SC", "Hiragino Sans", "Inter", "Noto Sans CJK SC", system-ui, sans-serif'
const monoStack =
  '"JetBrains Mono", "SFMono-Regular", "Cascadia Code", "PingFang SC", monospace'

export const themes: ThemeConfig[] = [
  {
    id: 'paper',
    name: { 'zh-CN': '暖棉纸', en: 'Warm paper', ja: '生成り紙' },
    surface: '#faf7f0',
    text: '#1f1c18',
    muted: '#6e655b',
    accent: '#c64b32',
    accentSoft: '#f5ece6',
    border: '#e5ddd0',
    codeBackground: '#25221f',
    headingFont: editorialSerif,
    bodyFont: modernSans,
    preview: ['#faf7f0', '#c64b32', '#6e655b'],
  },
  {
    id: 'sunrise',
    name: { 'zh-CN': '画廊白', en: 'Gallery white', ja: 'ギャラリー白' },
    surface: '#ffffff',
    text: '#161616',
    muted: '#666666',
    accent: '#d94e2a',
    accentSoft: '#f6f4f0',
    border: '#e5e3dd',
    codeBackground: '#1c1d20',
    headingFont: modernSans,
    bodyFont: modernSans,
    preview: ['#ffffff', '#161616', '#d94e2a'],
  },
  {
    id: 'forest',
    name: { 'zh-CN': '青苔', en: 'Botanical sage', ja: '苔紙' },
    surface: '#f3f6f0',
    text: '#1d2a22',
    muted: '#5c6d62',
    accent: '#2d6a4f',
    accentSoft: '#e6efe7',
    border: '#d3dfd5',
    codeBackground: '#1b2822',
    headingFont: editorialSerif,
    bodyFont: modernSans,
    preview: ['#f3f6f0', '#2d6a4f', '#89a894'],
  },
  {
    id: 'ocean',
    name: { 'zh-CN': '雾海', en: 'Mist slate', ja: '霧海' },
    surface: '#f3f6f9',
    text: '#192633',
    muted: '#5b6d7e',
    accent: '#1d6682',
    accentSoft: '#e5eff4',
    border: '#d0dee8',
    codeBackground: '#172531',
    headingFont: modernSans,
    bodyFont: modernSans,
    preview: ['#f3f6f9', '#1d6682', '#7ba3b8'],
  },
  {
    id: 'night',
    name: { 'zh-CN': '炭墨', en: 'Carbon ink', ja: '炭墨' },
    surface: '#16181b',
    text: '#eceae4',
    muted: '#9ba1a8',
    accent: '#e08e52',
    accentSoft: '#24282e',
    border: '#2d323a',
    codeBackground: '#0f1114',
    headingFont: editorialSerif,
    bodyFont: modernSans,
    preview: ['#16181b', '#e08e52', '#9ba1a8'],
  },
  {
    id: 'mono',
    name: { 'zh-CN': '铅字', en: 'Letterpress', ja: '活版印刷' },
    surface: '#f5f4f0',
    text: '#1a1a1a',
    muted: '#636360',
    accent: '#1a1a1a',
    accentSoft: '#eae8e1',
    border: '#d6d3ca',
    codeBackground: '#1d1d1c',
    headingFont: editorialSerif,
    bodyFont: editorialSerif,
    preview: ['#f5f4f0', '#1a1a1a', '#8c8a84'],
  },
  {
    id: 'berry',
    name: { 'zh-CN': '陶粉', en: 'Terracotta', ja: '紅土' },
    surface: '#faf4f2',
    text: '#2d1f21',
    muted: '#7d6266',
    accent: '#a14655',
    accentSoft: '#f4e5e7',
    border: '#e5d0d3',
    codeBackground: '#2a1e21',
    headingFont: editorialSerif,
    bodyFont: modernSans,
    preview: ['#faf4f2', '#a14655', '#c9979e'],
  },
  {
    id: 'terminal',
    name: { 'zh-CN': '终端', en: 'Terminal', ja: 'ターミナル' },
    surface: '#111613',
    text: '#d9e8de',
    muted: '#85a18e',
    accent: '#4cc38a',
    accentSoft: '#192a21',
    border: '#273e31',
    codeBackground: '#0a0e0c',
    headingFont: monoStack,
    bodyFont: monoStack,
    preview: ['#111613', '#4cc38a', '#85a18e'],
  },
  ...creatorThemes,
]

export const getTheme = (id: ThemeId) =>
  themes.find((theme) => theme.id === id) ?? themes[0]

export const isCreatorTheme = (id: ThemeId) =>
  creatorThemes.some((theme) => theme.id === id)

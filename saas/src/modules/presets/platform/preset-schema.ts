import { check, object } from '../../../platform/model.ts'

export const MAX_PRESETS_PER_USER = 20
export const MAX_CONFIG_BYTES = 16 * 1024
export const MAX_BG_BYTES = 1_572_864
export const MAX_AVATAR_BYTES = 262_144
export const MAX_TOTAL_ASSET_BYTES = 15 * 1024 * 1024
export const MAX_ASSETS_PER_USER = 20

const THEME_IDS = [
  'paper', 'sunrise', 'forest', 'ocean', 'night', 'mono', 'berry', 'terminal',
  'editorial', 'window', 'journal', 'glacier', 'noir', 'blueprint', 'poster', 'sakura',
] as const
const CANVAS_PRESETS = [
  'auto', 'square', 'portrait', 'xiaohongshu', 'social',
  'x', 'linkedin', 'wechat', 'a4', 'letter', 'custom',
] as const
const FONT_PRESETS = [
  'theme', 'editorial-serif', 'modern-sans', 'swiss-grotesk',
  'humanist-sans', 'literary-kai', 'mono-tech', 'display-cover',
] as const
const CARD_SURFACES = ['solid', 'glass'] as const
const GRAINS = ['none', 'paper', 'film'] as const
const BG_FADE_MODES = ['overall', 'gradient', 'feather', 'local'] as const
const BG_GRADIENT_TYPES = ['linear', 'radial', 'sector'] as const
const BG_SECTOR_DIRS = ['around', 'outward'] as const
const BG_FEATHER_SHAPES = ['rect', 'ellipse'] as const
const BG_FEATHER_EDGES = ['all', 'lr', 'tb', 'top', 'bottom', 'left', 'right'] as const
const BG_LOCAL_SHAPES = ['rect', 'ellipse'] as const
const SIGNATURE_STYLES = ['minimal', 'camera', 'stamp'] as const
const SIGNATURE_TONES = ['subtle', 'solid'] as const
const EXPORT_FORMATS = [
  'png', 'jpeg', 'webp', 'svg', 'pdf', 'print', 'clipboard', 'split-zip',
] as const
const PDF_SIZES = ['a4', 'letter'] as const
const PDF_ORIENTATIONS = ['portrait', 'landscape'] as const
const PDF_HEADER_STYLES = ['line', 'accent', 'band'] as const
const SPLIT_MODES = ['compact', 'fixed'] as const

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
const CONTROL_CHARS = /[\x00-\x1f\x7f]/g // eslint-disable-line no-control-regex

export type CloudBackgroundEffect = {
  mode: (typeof BG_FADE_MODES)[number]
  zoom: number
  posX: number
  posY: number
  opacity: number
  gradientType: (typeof BG_GRADIENT_TYPES)[number]
  angle: number
  fadeStart: number
  fadeEnd: number
  minOpacity: number
  centerX: number
  centerY: number
  sectorDirection: (typeof BG_SECTOR_DIRS)[number]
  reverse: boolean
  featherShape: (typeof BG_FEATHER_SHAPES)[number]
  featherEdges: (typeof BG_FEATHER_EDGES)[number]
  featherWidth: number
  featherSoftness: number
  edgeOpacity: number
  localShape: (typeof BG_LOCAL_SHAPES)[number]
  localX: number
  localY: number
  localW: number
  localH: number
  localFeather: number
  localOpacity: number
  localInvert: boolean
}

export type CloudPresetConfig = {
  themeId: (typeof THEME_IDS)[number]
  canvas: {
    preset: (typeof CANVAS_PRESETS)[number]
    width: number
    minHeight: number
    paddingX: number
    paddingY: number
    fontSize: number
    lineHeight: number
    cornerRadius: number
    transparent: boolean
    shadow: boolean
    backgroundColor: string
    gradient?: number
    gradientAngle?: number
    gradientStrength?: number
    fontPreset?: (typeof FONT_PRESETS)[number]
    backdropFrame?: boolean
    framePadding?: number
    cardSurface?: (typeof CARD_SURFACES)[number]
    grain?: (typeof GRAINS)[number]
    backgroundEffect?: CloudBackgroundEffect
  }
  signature: {
    style: (typeof SIGNATURE_STYLES)[number]
    tone: (typeof SIGNATURE_TONES)[number]
    custom?: boolean
    name?: string
    handle?: string
    tagline?: string
    squareLogo?: boolean
  }
  export: {
    format: (typeof EXPORT_FORMATS)[number]
    removeWatermark: boolean
    scale: 1 | 2 | 3
    quality: number
    pdfSize: (typeof PDF_SIZES)[number]
    pdfOrientation: (typeof PDF_ORIENTATIONS)[number]
    pdfMargin: number
    pdfPageNumbers: boolean
    pdfHeaderStyle?: (typeof PDF_HEADER_STYLES)[number]
    pdfCover?: boolean
    splitHeight: number
    splitMode: (typeof SPLIT_MODES)[number]
  }
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  check(typeof value === 'string' && (allowed as readonly string[]).includes(value), `无效字段: ${field}`)
  return value as T
}

function pickNumber(value: unknown, min: number, max: number, field: string, integer = false): number {
  check(
    typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      (!integer || Number.isInteger(value)),
    `数值超出范围: ${field}`,
  )
  return value
}

function pickBoolean(value: unknown, field: string): boolean {
  check(typeof value === 'boolean', `无效布尔值: ${field}`)
  return value
}

function pickOptionalText(value: unknown, max: number, field: string): string | undefined {
  if (value === undefined || value === null) return undefined
  check(typeof value === 'string', `无效文本: ${field}`)
  const clean = value.replace(CONTROL_CHARS, '').trim()
  check(clean.length <= max, `文本过长: ${field}`)
  return clean || undefined
}

export function validatePresetName(raw: unknown): string {
  check(typeof raw === 'string', '预设名称无效')
  const clean = raw.replace(CONTROL_CHARS, '').trim()
  check(clean.length >= 1 && clean.length <= 48, '预设名称须为 1–48 个字符')
  return clean
}

function validateBackgroundEffect(raw: unknown): CloudBackgroundEffect {
  check(object(raw), '背景图参数无效')
  return {
    mode: pickEnum(raw.mode, BG_FADE_MODES, 'backgroundEffect.mode'),
    zoom: pickNumber(raw.zoom, 100, 250, 'backgroundEffect.zoom'),
    posX: pickNumber(raw.posX, 0, 100, 'backgroundEffect.posX'),
    posY: pickNumber(raw.posY, 0, 100, 'backgroundEffect.posY'),
    opacity: pickNumber(raw.opacity, 0, 100, 'backgroundEffect.opacity'),
    gradientType: pickEnum(raw.gradientType, BG_GRADIENT_TYPES, 'backgroundEffect.gradientType'),
    angle: pickNumber(raw.angle, 0, 360, 'backgroundEffect.angle'),
    fadeStart: pickNumber(raw.fadeStart, 0, 98, 'backgroundEffect.fadeStart'),
    fadeEnd: pickNumber(raw.fadeEnd, 2, 100, 'backgroundEffect.fadeEnd'),
    minOpacity: pickNumber(raw.minOpacity, 0, 100, 'backgroundEffect.minOpacity'),
    centerX: pickNumber(raw.centerX, 0, 100, 'backgroundEffect.centerX'),
    centerY: pickNumber(raw.centerY, 0, 100, 'backgroundEffect.centerY'),
    sectorDirection: pickEnum(raw.sectorDirection, BG_SECTOR_DIRS, 'backgroundEffect.sectorDirection'),
    reverse: pickBoolean(raw.reverse, 'backgroundEffect.reverse'),
    featherShape: pickEnum(raw.featherShape, BG_FEATHER_SHAPES, 'backgroundEffect.featherShape'),
    featherEdges: pickEnum(raw.featherEdges, BG_FEATHER_EDGES, 'backgroundEffect.featherEdges'),
    featherWidth: pickNumber(raw.featherWidth, 2, 50, 'backgroundEffect.featherWidth'),
    featherSoftness: pickNumber(raw.featherSoftness, 10, 100, 'backgroundEffect.featherSoftness'),
    edgeOpacity: pickNumber(raw.edgeOpacity, 0, 100, 'backgroundEffect.edgeOpacity'),
    localShape: pickEnum(raw.localShape, BG_LOCAL_SHAPES, 'backgroundEffect.localShape'),
    localX: pickNumber(raw.localX, 0, 100, 'backgroundEffect.localX'),
    localY: pickNumber(raw.localY, 0, 100, 'backgroundEffect.localY'),
    localW: pickNumber(raw.localW, 6, 100, 'backgroundEffect.localW'),
    localH: pickNumber(raw.localH, 6, 100, 'backgroundEffect.localH'),
    localFeather: pickNumber(raw.localFeather, 0, 35, 'backgroundEffect.localFeather'),
    localOpacity: pickNumber(raw.localOpacity, 0, 100, 'backgroundEffect.localOpacity'),
    localInvert: pickBoolean(raw.localInvert, 'backgroundEffect.localInvert'),
  }
}

export function validateCloudPresetConfig(raw: unknown): CloudPresetConfig {
  check(object(raw), '预设内容无效')
  check(object(raw.canvas) && object(raw.signature) && object(raw.export), '预设结构不完整')
  const c = raw.canvas
  const s = raw.signature
  const e = raw.export

  const width = pickNumber(c.width, 320, 2400, 'canvas.width', true)
  const paddingX = pickNumber(c.paddingX, 0, 160, 'canvas.paddingX', true)
  check(width > 2 * paddingX, '画布宽度须大于两侧内边距')
  check(typeof c.backgroundColor === 'string' && HEX_COLOR.test(c.backgroundColor), '背景色格式无效')
  check(e.scale === 1 || e.scale === 2 || e.scale === 3, '缩放倍数无效')

  const canvas: CloudPresetConfig['canvas'] = {
    preset: pickEnum(c.preset, CANVAS_PRESETS, 'canvas.preset'),
    width,
    minHeight: pickNumber(c.minHeight, 320, 6000, 'canvas.minHeight', true),
    paddingX,
    paddingY: pickNumber(c.paddingY, 0, 160, 'canvas.paddingY', true),
    fontSize: pickNumber(c.fontSize, 18, 42, 'canvas.fontSize', true),
    lineHeight: pickNumber(c.lineHeight, 1.2, 2.2, 'canvas.lineHeight'),
    cornerRadius: pickNumber(c.cornerRadius, 0, 48, 'canvas.cornerRadius', true),
    transparent: pickBoolean(c.transparent, 'canvas.transparent'),
    shadow: pickBoolean(c.shadow, 'canvas.shadow'),
    backgroundColor: c.backgroundColor.toLowerCase(),
  }
  if (c.gradient !== undefined) canvas.gradient = pickNumber(c.gradient, 0, 11, 'canvas.gradient', true)
  if (c.gradientAngle !== undefined) canvas.gradientAngle = pickNumber(c.gradientAngle, 0, 360, 'canvas.gradientAngle', true)
  if (c.gradientStrength !== undefined) canvas.gradientStrength = pickNumber(c.gradientStrength, 5, 100, 'canvas.gradientStrength', true)
  if (c.fontPreset !== undefined) canvas.fontPreset = pickEnum(c.fontPreset, FONT_PRESETS, 'canvas.fontPreset')
  if (c.backdropFrame !== undefined) canvas.backdropFrame = pickBoolean(c.backdropFrame, 'canvas.backdropFrame')
  if (c.framePadding !== undefined) canvas.framePadding = pickNumber(c.framePadding, 24, 96, 'canvas.framePadding', true)
  if (c.cardSurface !== undefined) canvas.cardSurface = pickEnum(c.cardSurface, CARD_SURFACES, 'canvas.cardSurface')
  if (c.grain !== undefined) canvas.grain = pickEnum(c.grain, GRAINS, 'canvas.grain')
  if (c.backgroundEffect !== undefined) canvas.backgroundEffect = validateBackgroundEffect(c.backgroundEffect)

  const signature: CloudPresetConfig['signature'] = {
    style: pickEnum(s.style, SIGNATURE_STYLES, 'signature.style'),
    tone: pickEnum(s.tone, SIGNATURE_TONES, 'signature.tone'),
  }
  if (s.custom !== undefined) signature.custom = pickBoolean(s.custom, 'signature.custom')
  const sigName = pickOptionalText(s.name, 48, 'signature.name')
  const sigHandle = pickOptionalText(s.handle, 96, 'signature.handle')
  const sigTagline = pickOptionalText(s.tagline, 64, 'signature.tagline')
  if (sigName !== undefined) signature.name = sigName
  if (sigHandle !== undefined) signature.handle = sigHandle
  if (sigTagline !== undefined) signature.tagline = sigTagline
  if (s.squareLogo !== undefined) signature.squareLogo = pickBoolean(s.squareLogo, 'signature.squareLogo')

  const exp: CloudPresetConfig['export'] = {
    format: pickEnum(e.format, EXPORT_FORMATS, 'export.format'),
    removeWatermark: pickBoolean(e.removeWatermark, 'export.removeWatermark'),
    scale: e.scale,
    quality: pickNumber(e.quality, 0.5, 1, 'export.quality'),
    pdfSize: pickEnum(e.pdfSize, PDF_SIZES, 'export.pdfSize'),
    pdfOrientation: pickEnum(e.pdfOrientation, PDF_ORIENTATIONS, 'export.pdfOrientation'),
    pdfMargin: pickNumber(e.pdfMargin, 0, 30, 'export.pdfMargin', true),
    pdfPageNumbers: pickBoolean(e.pdfPageNumbers, 'export.pdfPageNumbers'),
    splitHeight: pickNumber(e.splitHeight, 640, 7000, 'export.splitHeight', true),
    splitMode: pickEnum(e.splitMode, SPLIT_MODES, 'export.splitMode'),
  }
  if (e.pdfHeaderStyle !== undefined) exp.pdfHeaderStyle = pickEnum(e.pdfHeaderStyle, PDF_HEADER_STYLES, 'export.pdfHeaderStyle')
  if (e.pdfCover !== undefined) exp.pdfCover = pickBoolean(e.pdfCover, 'export.pdfCover')

  const clean: CloudPresetConfig = {
    themeId: pickEnum(raw.themeId, THEME_IDS, 'themeId'),
    canvas,
    signature,
    export: exp,
  }
  const encoded = new TextEncoder().encode(JSON.stringify(clean))
  check(encoded.byteLength <= MAX_CONFIG_BYTES, '预设配置超过 16 KB 上限', 413)
  return clean
}

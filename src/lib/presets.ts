import { openDB } from 'idb'
import { z } from 'zod'
import { themes } from '../data/themes'
import { gradients } from '../data/creator'
import type { DocumentState } from '../types'
import { assetToBlob, getAsset, saveAsset } from './assets'

const integer = (max: number, min = 0) => z.int().min(min).max(max)
const image = z.string().regex(/^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-zA-Z0-9+/]+=*$/)
const backgroundEffectSchema = z.object({
  mode: z.enum(['overall', 'gradient', 'feather', 'local']),
  zoom: z.number().min(100).max(250),
  posX: z.number().min(0).max(100),
  posY: z.number().min(0).max(100),
  opacity: z.number().min(0).max(100),
  gradientType: z.enum(['linear', 'radial', 'sector']),
  angle: z.number().min(0).max(360),
  fadeStart: z.number().min(0).max(98),
  fadeEnd: z.number().min(2).max(100),
  minOpacity: z.number().min(0).max(100),
  centerX: z.number().min(0).max(100),
  centerY: z.number().min(0).max(100),
  sectorDirection: z.enum(['around', 'outward']),
  reverse: z.boolean(),
  featherShape: z.enum(['rect', 'ellipse']),
  featherEdges: z.enum(['all', 'lr', 'tb', 'top', 'bottom', 'left', 'right']),
  featherWidth: z.number().min(2).max(50),
  featherSoftness: z.number().min(10).max(100),
  edgeOpacity: z.number().min(0).max(100),
  localShape: z.enum(['rect', 'ellipse']),
  localX: z.number().min(0).max(100),
  localY: z.number().min(0).max(100),
  localW: z.number().min(6).max(100),
  localH: z.number().min(6).max(100),
  localFeather: z.number().min(0).max(35),
  localOpacity: z.number().min(0).max(100),
  localInvert: z.boolean(),
})
export const presetSchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(48),
  themeId: z.enum(themes.map((theme) => theme.id)),
  canvas: z
    .object({
      preset: z.enum([
        'auto',
        'square',
        'portrait',
        'xiaohongshu',
        'social',
        'x',
        'linkedin',
        'wechat',
        'a4',
        'letter',
        'custom',
      ]),
      width: integer(2400, 320),
      minHeight: integer(6000, 320),
      paddingX: integer(160),
      paddingY: integer(160),
      fontSize: integer(42, 18),
      lineHeight: z.number().min(1.2).max(2.2),
      cornerRadius: integer(48),
      transparent: z.boolean(),
      shadow: z.boolean(),
      backgroundColor: z.string().regex(/^#[a-fA-F0-9]{6}$/),
      gradient: integer(gradients.length - 1).optional(),
      gradientAngle: integer(360).optional(),
      gradientStrength: integer(100, 5).optional(),
      fontPreset: z
        .enum([
          'theme',
          'editorial-serif',
          'modern-sans',
          'swiss-grotesk',
          'humanist-sans',
          'literary-kai',
          'mono-tech',
          'display-cover',
        ])
        .optional(),
      backdropFrame: z.boolean().optional(),
      framePadding: integer(96, 24).optional(),
      cardSurface: z.enum(['solid', 'glass']).optional(),
      grain: z.enum(['none', 'paper', 'film']).optional(),
      backgroundEffect: backgroundEffectSchema.optional(),
    })
    .refine((c) => c.width > 2 * c.paddingX),
  signature: z.object({
    style: z.enum(['minimal', 'camera', 'stamp']),
    tone: z.enum(['subtle', 'solid']),
    custom: z.boolean().optional(),
    name: z.string().max(48).optional(),
    handle: z.string().max(96).optional(),
    tagline: z.string().max(64).optional(),
    avatar: image.max(350000).optional(),
    squareLogo: z.boolean().optional(),
  }),
  export: z.object({
    format: z.enum(['png', 'jpeg', 'webp', 'svg', 'pdf', 'print', 'clipboard', 'split-zip']),
    removeWatermark: z.boolean(),
    scale: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    quality: z.number().min(0.5).max(1),
    pdfSize: z.enum(['a4', 'letter']),
    pdfOrientation: z.enum(['portrait', 'landscape']),
    pdfMargin: integer(30),
    pdfPageNumbers: z.boolean(),
    pdfHeaderStyle: z.enum(['line', 'accent', 'band']).optional(),
    pdfCover: z.boolean().optional(),
    splitHeight: integer(7000, 640),
    splitMode: z.enum(['compact', 'fixed']),
  }),
  background: image.optional(),
  font: z
    .string()
    .regex(/^data:(?:font\/[\w.-]+|application\/[\w.-]+);base64,[a-zA-Z0-9+/]+=*$/)
    .optional(),
})
export type Preset = z.infer<typeof presetSchema>
export type SavedPreset = Preset & { id: string }
export const maxPresetSize = 32 * 1024 * 1024
const database = () =>
  openDB('markgleam-presets', 1, {
    upgrade(db) {
      db.createObjectStore('styles', { keyPath: 'id' })
    },
  })
export const listPresets = async (): Promise<SavedPreset[]> => (await database()).getAll('styles')
export const removePreset = async (id: string) => (await database()).delete('styles', id)
export async function storePreset(input: unknown, id: string = crypto.randomUUID()) {
  const preset = presetSchema.parse(input)
  if (new Blob([JSON.stringify(preset)]).size > maxPresetSize) throw new Error('size')
  await (await database()).put('styles', { ...preset, id })
  return id
}

async function embed(id?: string) {
  if (!id) return
  const asset = await getAsset(id)
  if (!asset) throw new Error('missing')
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(assetToBlob(asset))
  })
}

export function presetStyle(name: string, state: DocumentState) {
  const { themeId, canvas, signature } = state
  // 白名单只保留样式，排除正文、文件名、封面文案、任意 CSS 及本机素材 ID。
  const visible = signature.custom && !state.export.removeWatermark
  return presetSchema.parse({
    version: 1,
    name,
    themeId,
    canvas: { ...canvas, paddingX: Math.min(canvas.paddingX, Math.floor((canvas.width - 160) / 2)) },
    signature: visible
      ? { ...signature, tagline: signature.style === 'camera' ? signature.tagline : undefined }
      : { style: signature.style, tone: signature.tone },
    export: state.export,
  })
}

export async function capturePreset(name: string, state: DocumentState) {
  const { canvas } = state
  const [background, font] = await Promise.all([
    embed(canvas.transparent ? undefined : canvas.backgroundAssetId),
    embed(canvas.customFontAssetId),
  ])
  return presetSchema.parse({
    ...presetStyle(name, state),
    background,
    font,
  })
}

async function restore(data: string | undefined, kind: 'font' | 'image') {
  if (!data) return
  const blob = await (await fetch(data)).blob()
  const bytes = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const id =
    'preset-' +
    kind +
    '-' +
    Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  if (await getAsset(id)) return id
  if (kind === 'font') await new FontFace('Preset', bytes).load()
  else {
    const img = new Image()
    img.src = data
    await img.decode()
  }
  return (await saveAsset(new File([blob], 'preset-' + kind, { type: blob.type }), kind, id)).id
}

export async function applyPreset(input: unknown) {
  const preset = presetSchema.parse(input)
  const [backgroundAssetId, customFontAssetId] = await Promise.all([
    restore(preset.background, 'image'),
    restore(preset.font, 'font'),
  ])
  return {
    themeId: preset.themeId,
    signature: preset.signature,
    canvas: { ...preset.canvas, backgroundAssetId, customFontAssetId },
    export: preset.export,
  }
}

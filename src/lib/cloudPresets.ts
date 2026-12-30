import type {
  BackgroundImageConfig,
  CanvasPreset,
  CardSurfaceStyle,
  CanvasGrain,
  DocumentState,
  ExportFormat,
  FontPresetId,
  PdfOrientation,
  PdfSize,
  SignatureStyle,
  SignatureTone,
  SplitMode,
  ThemeId,
} from '../types'
import { assetToBlob, getAsset, saveAsset } from './assets'
import { RequestError } from './account'
import { capturePreset, presetSchema, type Preset } from './presets'

export interface CloudPresetConfig {
  themeId: ThemeId
  canvas: {
    preset: CanvasPreset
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
    fontPreset?: FontPresetId
    backdropFrame?: boolean
    framePadding?: number
    cardSurface?: CardSurfaceStyle
    grain?: CanvasGrain
    backgroundEffect?: BackgroundImageConfig
  }
  signature: {
    style: SignatureStyle
    tone: SignatureTone
    custom?: boolean
    name?: string
    handle?: string
    tagline?: string
    squareLogo?: boolean
  }
  export: {
    format: ExportFormat
    removeWatermark: boolean
    scale: 1 | 2 | 3
    quality: number
    pdfSize: PdfSize
    pdfOrientation: PdfOrientation
    pdfMargin: number
    pdfPageNumbers: boolean
    pdfHeaderStyle?: 'line' | 'accent' | 'band'
    pdfCover?: boolean
    splitHeight: number
    splitMode: SplitMode
  }
}

export interface CloudPresetItem {
  id: string
  name: string
  schemaVersion: number
  config: CloudPresetConfig
  bgAssetId: string | null
  avatarAssetId: string | null
  createdAt: number
  updatedAt: number
}

export interface CloudPresetListResponse {
  pro: boolean
  hasImageStorage: boolean
  limits: {
    maxPresets: number
    maxAssets: number
    maxTotalBytes: number
    maxBgBytes: number
    maxAvatarBytes: number
  }
  usage: {
    presets: number
    assets: number
    bytes: number
  }
  items: CloudPresetItem[]
}

const cloudAssetPrefix = 'cloud-'

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(blob)
  })

async function apiJson<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(20_000)
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    throw new RequestError(
      response.status,
      await response.json().catch(() => null),
    )
  }
  return response.json()
}

export const fetchCloudPresets = (signal?: AbortSignal) =>
  apiJson<CloudPresetListResponse>('presets', undefined, signal)

export const saveCloudPreset = (payload: {
  id?: string
  name: string
  config: CloudPresetConfig
  bgAssetId?: string | null
  avatarAssetId?: string | null
}) => apiJson<CloudPresetItem>('presets/save', payload)

export const deleteCloudPreset = (id: string) =>
  apiJson<{ ok: boolean }>('presets/delete', { id })

export async function uploadCloudAsset(
  blob: Blob,
  kind: 'background' | 'avatar',
): Promise<{ id: string; kind: 'background' | 'avatar'; size: number; deduplicated: boolean }> {
  const mime = ['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)
    ? blob.type
    : 'image/png'
  const response = await fetch(`/api/presets/assets?kind=${kind}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    headers: { 'Content-Type': mime },
    body: blob,
  })
  if (!response.ok) {
    throw new RequestError(
      response.status,
      await response.json().catch(() => null),
    )
  }
  return response.json()
}

async function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

export async function prepareCloudImage(
  blob: Blob,
  kind: 'background' | 'avatar',
): Promise<Blob> {
  if (typeof document === 'undefined') return blob
  if (kind === 'avatar') {
    if (
      ['image/png', 'image/jpeg', 'image/webp'].includes(blob.type) &&
      blob.size <= 240_000
    ) {
      return blob
    }
    const url = URL.createObjectURL(blob)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 192
      const ctx = canvas.getContext('2d')
      if (!ctx) return blob
      const ratio = 192 / Math.max(img.naturalWidth, img.naturalHeight)
      const w = img.naturalWidth * ratio
      const h = img.naturalHeight * ratio
      ctx.drawImage(img, (192 - w) / 2, (192 - h) / 2, w, h)
      return (await canvasToBlob(canvas, 'image/png')) ?? blob
    } catch {
      return blob
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  // Background image: keep reasonable size (max 1920px, <= 1.4 MB)
  if (
    ['image/jpeg', 'image/png', 'image/webp'].includes(blob.type) &&
    blob.size <= 1_400_000
  ) {
    return blob
  }
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const maxDim = 1920
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return blob
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const first = await canvasToBlob(canvas, 'image/jpeg', 0.86)
    if (first && first.size <= 1_400_000) return first
    const second = await canvasToBlob(canvas, 'image/jpeg', 0.72)
    return second ?? first ?? blob
  } catch {
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function ensureLocalCloudAsset(
  assetId: string,
  kind: 'background' | 'avatar',
): Promise<string> {
  const localId = cloudAssetPrefix + assetId
  const cached = await getAsset(localId)
  if (cached) {
    return kind === 'avatar' ? blobToDataUrl(assetToBlob(cached)) : localId
  }
  const response = await fetch(`/api/presets/assets/${assetId}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(25_000),
  })
  if (!response.ok) throw new RequestError(response.status)
  const blob = await response.blob()
  if (kind === 'avatar') {
    await saveAsset(
      new File([blob], `cloud-avatar-${assetId}`, { type: blob.type }),
      'image',
      localId,
    )
    return blobToDataUrl(blob)
  }
  await saveAsset(
    new File([blob], `cloud-bg-${assetId}`, { type: blob.type }),
    'image',
    localId,
  )
  return localId
}

export function buildCloudConfig(state: DocumentState): CloudPresetConfig {
  const visibleCustom = state.signature.custom && !state.export.removeWatermark
  const canvas: CloudPresetConfig['canvas'] = {
    preset: state.canvas.preset,
    width: Math.round(state.canvas.width),
    minHeight: Math.round(state.canvas.minHeight),
    paddingX: Math.round(state.canvas.paddingX),
    paddingY: Math.round(state.canvas.paddingY),
    fontSize: Math.round(state.canvas.fontSize),
    lineHeight: state.canvas.lineHeight,
    cornerRadius: Math.round(state.canvas.cornerRadius),
    transparent: state.canvas.transparent,
    shadow: state.canvas.shadow,
    backgroundColor: state.canvas.backgroundColor,
    ...(state.canvas.gradient !== undefined ? { gradient: state.canvas.gradient } : {}),
    ...(state.canvas.gradientAngle !== undefined ? { gradientAngle: Math.round(state.canvas.gradientAngle) } : {}),
    ...(state.canvas.gradientStrength !== undefined ? { gradientStrength: Math.round(state.canvas.gradientStrength) } : {}),
    ...(state.canvas.fontPreset !== undefined ? { fontPreset: state.canvas.fontPreset } : {}),
    ...(state.canvas.backdropFrame !== undefined ? { backdropFrame: state.canvas.backdropFrame } : {}),
    ...(state.canvas.framePadding !== undefined ? { framePadding: Math.round(state.canvas.framePadding) } : {}),
    ...(state.canvas.cardSurface !== undefined ? { cardSurface: state.canvas.cardSurface } : {}),
    ...(state.canvas.grain !== undefined ? { grain: state.canvas.grain } : {}),
    ...(state.canvas.backgroundEffect !== undefined ? { backgroundEffect: state.canvas.backgroundEffect } : {}),
  }
  const signature: CloudPresetConfig['signature'] = visibleCustom
    ? {
        style: state.signature.style,
        tone: state.signature.tone,
        custom: true,
        ...(state.signature.name ? { name: state.signature.name.slice(0, 48) } : {}),
        ...(state.signature.handle ? { handle: state.signature.handle.slice(0, 96) } : {}),
        ...(state.signature.style === 'camera' && state.signature.tagline
          ? { tagline: state.signature.tagline.slice(0, 64) }
          : {}),
        ...(state.signature.squareLogo !== undefined
          ? { squareLogo: state.signature.squareLogo }
          : {}),
      }
    : {
        style: state.signature.style,
        tone: state.signature.tone,
      }
  const exp: CloudPresetConfig['export'] = {
    format: state.export.format,
    removeWatermark: state.export.removeWatermark,
    scale: state.export.scale,
    quality: state.export.quality,
    pdfSize: state.export.pdfSize,
    pdfOrientation: state.export.pdfOrientation,
    pdfMargin: Math.round(state.export.pdfMargin),
    pdfPageNumbers: state.export.pdfPageNumbers,
    ...(state.export.pdfHeaderStyle !== undefined ? { pdfHeaderStyle: state.export.pdfHeaderStyle } : {}),
    ...(state.export.pdfCover !== undefined ? { pdfCover: state.export.pdfCover } : {}),
    splitHeight: Math.round(state.export.splitHeight),
    splitMode: state.export.splitMode,
  }
  return {
    themeId: state.themeId,
    canvas,
    signature,
    export: exp,
  }
}

export async function captureCloudPreset(
  name: string,
  state: DocumentState,
  hasImageStorage: boolean,
  existingId?: string,
) {
  const config = buildCloudConfig(state)
  let bgAssetId: string | null = null
  let avatarAssetId: string | null = null

  if (hasImageStorage && !state.canvas.transparent && state.canvas.backgroundAssetId) {
    const asset = await getAsset(state.canvas.backgroundAssetId)
    if (asset) {
      const prepared = await prepareCloudImage(assetToBlob(asset), 'background')
      const uploaded = await uploadCloudAsset(prepared, 'background')
      bgAssetId = uploaded.id
    }
  }

  if (
    hasImageStorage &&
    state.signature.custom &&
    !state.export.removeWatermark &&
    state.signature.avatar
  ) {
    const rawBlob = await (await fetch(state.signature.avatar)).blob()
    const prepared = await prepareCloudImage(rawBlob, 'avatar')
    const uploaded = await uploadCloudAsset(prepared, 'avatar')
    avatarAssetId = uploaded.id
  }

  return saveCloudPreset({
    id: existingId,
    name,
    config,
    bgAssetId,
    avatarAssetId,
  })
}

export async function importJsonToCloud(
  raw: unknown,
  existingNames: string[],
  hasImageStorage: boolean,
) {
  const preset = presetSchema.parse(raw)
  let index = 1
  let label = preset.name
  while (existingNames.includes(label)) {
    label = `${preset.name.slice(0, 40)} (${++index})`
  }
  let bgAssetId: string | null = null
  let avatarAssetId: string | null = null

  if (hasImageStorage && preset.background && !preset.canvas.transparent) {
    const rawBlob = await (await fetch(preset.background)).blob()
    const prepared = await prepareCloudImage(rawBlob, 'background')
    const uploaded = await uploadCloudAsset(prepared, 'background')
    bgAssetId = uploaded.id
  }
  if (hasImageStorage && preset.signature.avatar) {
    const rawBlob = await (await fetch(preset.signature.avatar)).blob()
    const prepared = await prepareCloudImage(rawBlob, 'avatar')
    const uploaded = await uploadCloudAsset(prepared, 'avatar')
    avatarAssetId = uploaded.id
  }

  const { avatar: _avatar, ...sigRest } = preset.signature
  void _avatar
  return saveCloudPreset({
    name: label,
    config: {
      themeId: preset.themeId,
      canvas: preset.canvas,
      signature: sigRest,
      export: preset.export,
    },
    bgAssetId,
    avatarAssetId,
  })
}

export async function exportCloudPresetAsJson(item: CloudPresetItem): Promise<Preset> {
  const [background, avatar] = await Promise.all([
    item.bgAssetId
      ? ensureLocalCloudAsset(item.bgAssetId, 'background').then(async (localId) => {
          const rec = await getAsset(localId)
          return rec ? blobToDataUrl(assetToBlob(rec)) : undefined
        })
      : Promise.resolve(undefined),
    item.avatarAssetId
      ? ensureLocalCloudAsset(item.avatarAssetId, 'avatar')
      : Promise.resolve(undefined),
  ])
  return presetSchema.parse({
    version: 1,
    name: item.name,
    themeId: item.config.themeId,
    canvas: item.config.canvas,
    signature: {
      ...item.config.signature,
      ...(avatar ? { avatar } : {}),
    },
    export: item.config.export,
    ...(background ? { background } : {}),
  })
}

export async function applyCloudPreset(item: CloudPresetItem) {
  const [backgroundAssetId, avatar] = await Promise.all([
    item.bgAssetId ? ensureLocalCloudAsset(item.bgAssetId, 'background') : Promise.resolve(undefined),
    item.avatarAssetId ? ensureLocalCloudAsset(item.avatarAssetId, 'avatar') : Promise.resolve(undefined),
  ])
  return {
    themeId: item.config.themeId,
    canvas: {
      ...item.config.canvas,
      backgroundAssetId,
      customFontAssetId: undefined,
    },
    signature: {
      ...item.config.signature,
      ...(avatar ? { avatar } : {}),
    },
    export: item.config.export,
  }
}

export async function captureLocalPresetFallback(name: string, state: DocumentState) {
  return capturePreset(name, state)
}

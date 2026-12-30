import type { DocumentState } from '../types'
import { assetToBlob, getAsset, saveAsset } from './assets'
import { request, RequestError } from './account'
import { presetStyle, presetSchema, type Preset } from './presets'

type CloudPresetConfig = Pick<Preset, 'themeId' | 'canvas' | 'export'> & {
  signature: Omit<Preset['signature'], 'avatar'>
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
  ownerId: string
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

export const fetchCloudPresets = (signal?: AbortSignal) =>
  request<CloudPresetListResponse>('presets', undefined, { signal })

export const deleteCloudPreset = ({ id, updatedAt }: Pick<CloudPresetItem, 'id' | 'updatedAt'>) =>
  request<{ ok: boolean }>('presets/delete', { id, updatedAt })

export class PresetImageError extends Error {}

export async function prepareCloudImage(blob: Blob, kind: 'background' | 'avatar') {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const w = image.naturalWidth
    const h = image.naturalHeight
    if (!w || !h) throw new PresetImageError()
    const logo = kind === 'avatar'
    // 与服务端静态图像校验一致，手机照片即使压缩得很小也可能超出像素上限。
    const scale = Math.min(1, (logo ? 192 : 1920) / Math.max(w, h), Math.sqrt(2_000_000 / (w * h)))
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new PresetImageError()
    for (const factor of [1, 0.75, 0.5, 0.35]) {
      canvas.width = Math.max(1, Math.floor(w * scale * factor))
      canvas.height = Math.max(1, Math.floor(h * scale * factor))
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      // 重新编码去除元数据，保留透明通道。浏览器不支持 WebP 时回退为 PNG。
      const type = logo ? 'image/png' : blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp'
      const result = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9))
      if (result && result.size <= (logo ? 262_144 : 1_572_864)) return result
    }
    throw new PresetImageError()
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
    await saveAsset(new File([blob], `cloud-avatar-${assetId}`, { type: blob.type }), 'image', localId)
    return blobToDataUrl(blob)
  }
  await saveAsset(new File([blob], `cloud-bg-${assetId}`, { type: blob.type }), 'image', localId)
  return localId
}

export async function captureCloudPreset(
  name: string,
  state: DocumentState,
  cloud: CloudPresetListResponse,
  existing?: Pick<CloudPresetItem, 'id' | 'updatedAt'>,
) {
  const style = presetStyle(name, state)
  const { avatar, ...signature } = style.signature
  const bg = !state.canvas.transparent && state.canvas.backgroundAssetId
  const payload = {
    ownerId: cloud.ownerId,
    id: existing?.id,
    updatedAt: existing?.updatedAt,
    name: style.name,
    config: { themeId: style.themeId, canvas: style.canvas, signature, export: style.export },
  }
  if (!bg && !avatar) return request<CloudPresetItem>('presets/save', payload)
  if (!cloud.hasImageStorage) throw new PresetImageError()

  const form = new FormData()
  form.set('payload', JSON.stringify(payload))
  if (bg) {
    const asset = await getAsset(bg)
    if (!asset) throw new PresetImageError()
    const blob = assetToBlob(asset)
    // 已下载的预设素材使用原字节，避免连续套用、另存时反复有损压缩。
    form.set(
      'background',
      bg.startsWith(cloudAssetPrefix) ? blob : await prepareCloudImage(blob, 'background'),
      'background',
    )
  }
  if (avatar) {
    const blob = await (await fetch(avatar)).blob()
    form.set('avatar', await prepareCloudImage(blob, 'avatar'), 'avatar')
  }
  const response = await fetch('/api/presets/save', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    body: form,
  })
  if (!response.ok) throw new RequestError(response.status)
  return (await response.json()) as CloudPresetItem
}

export async function exportCloudPresetAsJson(item: CloudPresetItem): Promise<Preset> {
  const [background, avatar] = await Promise.all([
    item.bgAssetId
      ? ensureLocalCloudAsset(item.bgAssetId, 'background').then(async (localId) => {
          const rec = await getAsset(localId)
          if (!rec) throw new PresetImageError()
          return blobToDataUrl(assetToBlob(rec))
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
    item.avatarAssetId
      ? ensureLocalCloudAsset(item.avatarAssetId, 'avatar')
      : Promise.resolve(undefined),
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

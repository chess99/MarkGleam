import type { BackgroundImageConfig, CanvasConfig } from '../types'

export const defaultBackgroundEffect: BackgroundImageConfig = {
  mode: 'overall',
  zoom: 100,
  posX: 50,
  posY: 50,
  opacity: 35,
  gradientType: 'linear',
  angle: 0,
  fadeStart: 10,
  fadeEnd: 90,
  minOpacity: 0,
  centerX: 50,
  centerY: 50,
  sectorDirection: 'around',
  reverse: false,
  featherShape: 'rect',
  featherEdges: 'all',
  featherWidth: 24,
  featherSoftness: 72,
  edgeOpacity: 0,
  localShape: 'rect',
  localX: 50,
  localY: 50,
  localW: 65,
  localH: 55,
  localFeather: 10,
  localOpacity: 12,
  localInvert: false,
}

const clamp = (value: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, value))

const smoothstep = (edge0: number, edge1: number, x: number) => {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0
  const t = clamp((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

export const hasProBackgroundEffect = (canvas: CanvasConfig) =>
  !canvas.transparent &&
  Boolean(canvas.backgroundAssetId) &&
  Boolean(canvas.backgroundEffect && canvas.backgroundEffect.mode !== 'overall')

/**
 * Pure normalized alpha mask calculator mirroring ImageFader's four modes:
 * overall opacity, gradient fade (linear/radial/sector), edge feather
 * (rectangle edges/ellipse focus), and parameterized local region fade.
 */
export function computeAlphaFactor(
  nx: number,
  ny: number,
  raw: BackgroundImageConfig,
): number {
  const cfg = { ...defaultBackgroundEffect, ...raw }

  if (cfg.mode === 'overall') {
    return clamp(cfg.opacity / 100)
  }

  if (cfg.mode === 'gradient') {
    const minAlpha = clamp(cfg.minOpacity / 100)
    const start = clamp(Math.min(cfg.fadeStart, cfg.fadeEnd - 1) / 100)
    const end = clamp(Math.max(cfg.fadeEnd, cfg.fadeStart + 1) / 100)
    let progress: number

    if (cfg.gradientType === 'linear') {
      const rad = (cfg.angle * Math.PI) / 180
      const dx = Math.cos(rad)
      const dy = Math.sin(rad)
      const span = Math.abs(dx) + Math.abs(dy) || 1
      const projected = (nx - 0.5) * dx + (ny - 0.5) * dy
      progress = clamp(projected / span + 0.5)
    } else if (cfg.gradientType === 'radial') {
      const cx = cfg.centerX / 100
      const cy = cfg.centerY / 100
      const maxDist = Math.max(
        Math.hypot(cx, cy),
        Math.hypot(1 - cx, cy),
        Math.hypot(cx, 1 - cy),
        Math.hypot(1 - cx, 1 - cy),
      ) || 1
      progress = clamp(Math.hypot(nx - cx, ny - cy) / maxDist)
    } else {
      const cx = cfg.centerX / 100
      const cy = cfg.centerY / 100
      const dx = nx - cx
      const dy = ny - cy
      if (cfg.sectorDirection === 'around') {
        const rawAngle = (Math.atan2(dy, dx) * 180) / Math.PI
        const shifted = (rawAngle - cfg.angle + 720) % 360
        progress = clamp(shifted / 360)
      } else {
        const rawAngle = (Math.atan2(dy, dx) * 180) / Math.PI
        const delta = Math.abs((((rawAngle - cfg.angle) % 360) + 540) % 360 - 180)
        const halfSpread = Math.max(15, ((cfg.fadeEnd - cfg.fadeStart) / 100) * 180)
        const coneWeight = 1 - smoothstep(halfSpread * 0.65, halfSpread, delta)
        const maxDist = Math.max(
          Math.hypot(cx, cy),
          Math.hypot(1 - cx, cy),
          Math.hypot(cx, 1 - cy),
          Math.hypot(1 - cx, 1 - cy),
        ) || 1
        const radial = clamp(Math.hypot(dx, dy) / maxDist)
        progress = radial * coneWeight
      }
    }

    let t = smoothstep(start, end, progress)
    if (cfg.reverse) t = 1 - t
    return 1 - t * (1 - minAlpha)
  }

  if (cfg.mode === 'feather') {
    const edgeAlpha = clamp(cfg.edgeOpacity / 100)
    const width = Math.max(0.02, clamp(cfg.featherWidth / 100, 0.02, 0.5))
    const softness = clamp(cfg.featherSoftness / 100, 0.1, 1)
    let visibility: number

    if (cfg.featherShape === 'ellipse') {
      const dist = Math.hypot((nx - 0.5) * 2, (ny - 0.5) * 2)
      const inner = Math.max(0, 1 - width * 1.8)
      const raw = 1 - smoothstep(inner, 1, dist)
      visibility = Math.pow(raw, 0.65 + (1 - softness) * 1.2)
    } else {
      const distances: number[] = []
      const edges = cfg.featherEdges
      if (edges === 'all' || edges === 'tb' || edges === 'top') distances.push(ny)
      if (edges === 'all' || edges === 'tb' || edges === 'bottom') distances.push(1 - ny)
      if (edges === 'all' || edges === 'lr' || edges === 'left') distances.push(nx)
      if (edges === 'all' || edges === 'lr' || edges === 'right') distances.push(1 - nx)
      const minEdge = distances.length ? Math.min(...distances) : 1
      const raw = smoothstep(0, width, minEdge)
      const gamma = 0.6 + (1 - softness) * 1.4
      visibility = Math.pow(raw, gamma)
    }

    if (cfg.reverse) visibility = 1 - visibility
    return edgeAlpha + visibility * (1 - edgeAlpha)
  }

  // Local region opacity (parameterized rect / ellipse)
  const localAlpha = clamp(cfg.localOpacity / 100)
  const cx = cfg.localX / 100
  const cy = cfg.localY / 100
  const halfW = Math.max(0.03, clamp(cfg.localW / 200, 0.03, 0.75))
  const halfH = Math.max(0.03, clamp(cfg.localH / 200, 0.03, 0.75))
  const feather = clamp(cfg.localFeather / 100, 0, 0.35)

  let signedDist: number
  if (cfg.localShape === 'ellipse') {
    const r = Math.hypot((nx - cx) / halfW, (ny - cy) / halfH)
    signedDist = r - 1
  } else {
    const dx = Math.abs(nx - cx) - halfW
    const dy = Math.abs(ny - cy) - halfH
    signedDist = Math.max(dx, dy)
  }

  const normalizedFeather = Math.max(0.004, feather * (cfg.localShape === 'ellipse' ? 2.5 : 1))
  // Inside region => mask = 1 (affected by localOpacity); outside => mask = 0.
  let mask = 1 - smoothstep(-normalizedFeather, normalizedFeather, signedDist)
  if (cfg.localInvert) mask = 1 - mask
  return 1 - mask * (1 - localAlpha)
}

export async function renderFadedBackground(
  sourceUrl: string,
  targetWidth: number,
  targetHeight: number,
  rawConfig: BackgroundImageConfig,
): Promise<string | undefined> {
  if (typeof document === 'undefined' || !targetWidth || !targetHeight) {
    return undefined
  }

  const cfg = { ...defaultBackgroundEffect, ...rawConfig }
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.src = sourceUrl
  await image.decode()

  const aspect = Math.max(0.1, Math.min(10, targetWidth / targetHeight))
  const maxSide = 1440
  const outW = aspect >= 1 ? maxSide : Math.max(64, Math.round(maxSide * aspect))
  const outH = aspect >= 1 ? Math.max(64, Math.round(maxSide / aspect)) : maxSide

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined

  const imgAspect = image.naturalWidth / Math.max(1, image.naturalHeight)
  const zoom = clamp(cfg.zoom / 100, 1, 2.5)
  let drawW: number
  let drawH: number
  if (imgAspect > outW / outH) {
    drawH = outH * zoom
    drawW = drawH * imgAspect
  } else {
    drawW = outW * zoom
    drawH = drawW / imgAspect
  }
  const offsetX = (outW - drawW) * clamp(cfg.posX / 100)
  const offsetY = (outH - drawH) * clamp(cfg.posY / 100)

  ctx.clearRect(0, 0, outW, outH)
  ctx.drawImage(image, offsetX, offsetY, drawW, drawH)

  const maskW = Math.min(outW, 320)
  const maskH = Math.max(16, Math.round((maskW * outH) / outW))
  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = maskW
  maskCanvas.height = maskH
  const maskCtx = maskCanvas.getContext('2d')
  if (!maskCtx) return undefined

  const imgData = maskCtx.createImageData(maskW, maskH)
  const pixels = imgData.data
  for (let y = 0; y < maskH; y += 1) {
    const ny = (y + 0.5) / maskH
    for (let x = 0; x < maskW; x += 1) {
      const nx = (x + 0.5) / maskW
      const alpha = Math.round(clamp(computeAlphaFactor(nx, ny, cfg)) * 255)
      const i = (y * maskW + x) * 4
      pixels[i] = 255
      pixels[i + 1] = 255
      pixels[i + 2] = 255
      pixels[i + 3] = alpha
    }
  }
  maskCtx.putImageData(imgData, 0, 0)

  ctx.globalCompositeOperation = 'destination-in'
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(maskCanvas, 0, 0, outW, outH)
  ctx.globalCompositeOperation = 'source-over'

  return canvas.toDataURL('image/png')
}

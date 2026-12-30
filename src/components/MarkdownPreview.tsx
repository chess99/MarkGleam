import { gradient } from '../data/creator'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { Components } from 'react-markdown'
import { getTheme } from '../data/themes'
import { getFontPreset } from '../data/fonts'
import { t } from '../i18n'
import { loadAssetUrl } from '../lib/assets'
import { backgroundMask, defaultBackgroundEffect } from '../lib/backgroundFade'
import { scopeCustomCss } from '../lib/css'
import { remarkPageBreak } from '../lib/pagebreak'
import { resolveEffectiveStyle } from '../lib/proFeatures'
import { getSplitPagePlan, type SplitPagePlan } from '../lib/splitPagination'
import { useAppStore } from '../store'
import type { InputKind } from '../types'
import { AssetImage } from './AssetImage'
import { useAccount } from './AccountProvider'
import { CodePreview } from './CodePreview'
import { ExportSignature } from './ExportSignature'
import { FormulaPreview } from './FormulaPreview'
import { MermaidBlock } from './MermaidBlock'

interface MarkdownPreviewProps {
  surfaceRef: React.RefObject<HTMLDivElement | null>
  onSurfaceReady?: (surface: HTMLDivElement) => void
  onHeightChange?: (height: number) => void
  onSplitPlanChange?: (summary?: {
    pages: number
    oversizedBlocks: number
    pageHeight: number
  }) => void
  source?: string
  inputKind?: InputKind
  codeLanguage?: string
  surfaceId?: string
  forceFree?: boolean
}

// 画布尺寸、配色和账号状态变化时复用解析结果。
const MarkdownContent = memo(ReactMarkdown)
const remarkPlugins = [remarkPageBreak, remarkGfm, remarkMath]
type RehypePlugin = NonNullable<
  ComponentProps<typeof ReactMarkdown>['rehypePlugins']
>[number]

const containsMath = (markdown: string) =>
  /(^|[^\\])\${1,2}(?!\s)[\s\S]*?\${1,2}/m.test(markdown)

const containsHighlightedCode = (markdown: string) =>
  /^```(?!mermaid(?:\s|$))[\w-]+/m.test(markdown)

const markdownUrlTransform = (url: string) =>
  url.startsWith('md2img-asset://') ? url : defaultUrlTransform(url)

const markdownComponents = {
  img: AssetImage,
  code({ className, children, ...props }) {
    const language = /language-([\w-]+)/.exec(className ?? '')?.[1]
    const content = String(children).replace(/\n$/, '')
    if (language === 'mermaid') {
      return <MermaidBlock chart={content} />
    }
    return (
      <code className={className} {...props}>
        {children}
      </code>
    )
  },
} satisfies Components

export function MarkdownPreview({
  surfaceRef,
  onSurfaceReady,
  onHeightChange,
  onSplitPlanChange,
  source,
  inputKind: explicitInputKind,
  codeLanguage: explicitCodeLanguage,
  surfaceId = 'md2img-export-surface',
  forceFree = false,
}: MarkdownPreviewProps) {
  const storedMarkdown = useAppStore((state) => state.markdown)
  const storedInputKind = useAppStore((state) => state.inputKind)
  const storedCodeLanguage = useAppStore((state) => state.codeLanguage)
  const markdown = source ?? storedMarkdown
  const inputKind = explicitInputKind ?? storedInputKind
  const codeLanguage = explicitCodeLanguage ?? storedCodeLanguage
  const selectedTheme = useAppStore((state) => state.themeId)
  const freeThemeId = useAppStore((state) => state.freeThemeId)
  const freeRemoveWatermark = useAppStore((state) => state.freeRemoveWatermark)
  const proPreviewSuppressed = useAppStore(
    (state) => state.proPreviewSuppressed,
  )
  const canvas = useAppStore((state) => state.canvas)
  const signature = useAppStore((state) => state.signature)
  const exportConfig = useAppStore((state) => state.export)
  const { pro } = useAccount()
  const effective = useMemo(
    () =>
      resolveEffectiveStyle(
        {
          themeId: selectedTheme,
          freeThemeId,
          freeRemoveWatermark,
          proPreviewSuppressed: forceFree ? true : proPreviewSuppressed,
          canvas,
          signature,
          export: exportConfig,
        },
        forceFree ? false : pro,
      ),
    [
      canvas,
      exportConfig,
      forceFree,
      freeRemoveWatermark,
      freeThemeId,
      pro,
      proPreviewSuppressed,
      selectedTheme,
      signature,
    ],
  )
  const themeId = effective.themeId
  const locale = useAppStore((state) => state.locale)
  const customCss = useAppStore((state) => state.customCss)
  const containerRef = useRef<HTMLDivElement>(null)
  const [surfaceHeight, setSurfaceHeight] = useState(canvas.minHeight)
  const [surfaceNode, setSurfaceNode] = useState<HTMLDivElement | null>(null)
  const [splitPlan, setSplitPlan] = useState<SplitPagePlan>()
  const [scopedCss, setScopedCss] = useState('')
  const [backgroundAsset, setBackgroundAsset] = useState<{
    id: string
    url?: string
  }>()
  const [katexPlugin, setKatexPlugin] = useState<RehypePlugin | null>()
  const [highlightPlugin, setHighlightPlugin] = useState<RehypePlugin | null>()
  const theme = useMemo(() => getTheme(themeId), [themeId])
  const cleanExportEnabled = effective.hideSignature
  const needsKatex = useMemo(
    () => inputKind === 'markdown' && containsMath(markdown),
    [inputKind, markdown],
  )
  const needsHighlight = useMemo(
    () => inputKind === 'markdown' && containsHighlightedCode(markdown),
    [inputKind, markdown],
  )
  const rehypePlugins = useMemo(
    () =>
      [
        needsKatex ? katexPlugin : undefined,
        needsHighlight ? highlightPlugin : undefined,
      ].filter(Boolean) as NonNullable<
        ComponentProps<typeof ReactMarkdown>['rehypePlugins']
      >,
    [highlightPlugin, katexPlugin, needsHighlight, needsKatex],
  )
  const markdownPluginsLoading =
    inputKind === 'markdown' &&
    ((needsKatex && katexPlugin === undefined) || (needsHighlight && highlightPlugin === undefined))
  const formulaUnavailable = needsKatex && katexPlugin === null
  const splitPreviewEnabled = exportConfig.format === 'split-zip'
  const fixedPagePreview =
    splitPreviewEnabled && exportConfig.splitMode === 'fixed'

  const setSurface = useCallback(
    (node: HTMLDivElement | null) => {
      surfaceRef.current = node
      setSurfaceNode(node)
      if (node) onSurfaceReady?.(node)
    },
    [onSurfaceReady, surfaceRef],
  )

  useEffect(() => {
    if (!needsKatex || katexPlugin !== undefined) return
    let active = true
    void Promise.all([import('rehype-katex'), import('katex/dist/katex.min.css')]).then(
      ([{ default: plugin }]) => { if (active) setKatexPlugin(() => plugin) },
      () => { if (active) setKatexPlugin(null) },
    )
    return () => {
      active = false
    }
  }, [katexPlugin, needsKatex])

  useEffect(() => {
    if (!needsHighlight || highlightPlugin !== undefined) return
    let active = true
    void import('rehype-highlight').then(
      ({ default: plugin }) => { if (active) setHighlightPlugin(() => plugin) },
      () => { if (active) setHighlightPlugin(null) },
    )
    return () => {
      active = false
    }
  }, [highlightPlugin, needsHighlight])

  useEffect(() => {
    scopeCustomCss(customCss).then(setScopedCss)
  }, [customCss])

  useEffect(() => {
    const assetId = canvas.backgroundAssetId
    if (!assetId) return
    let active = true
    let currentUrl: string | undefined
    loadAssetUrl(assetId)
      .then((url) => {
        if (!active) {
          if (url) URL.revokeObjectURL(url)
          return
        }
        currentUrl = url
        setBackgroundAsset({ id: assetId, url })
      })
      .catch(() => {
        if (active) setBackgroundAsset({ id: assetId })
      })
    return () => {
      active = false
      if (currentUrl) URL.revokeObjectURL(currentUrl)
    }
  }, [canvas.backgroundAssetId])

  useEffect(() => {
    let active = true
    let fontUrl: string | undefined
    let fontFace: FontFace | undefined
    if (!canvas.customFontAssetId) return

    loadAssetUrl(canvas.customFontAssetId)
      .then(async (url) => {
        if (!url) return
        if (!active) {
          URL.revokeObjectURL(url)
          return
        }
        fontUrl = url
        fontFace = new FontFace('MarkGleam Custom', `url(${url})`)
        await fontFace.load()
        if (active) document.fonts.add(fontFace)
      })
      .catch(() => undefined)

    return () => {
      active = false
      if (fontFace) document.fonts.delete(fontFace)
      if (fontUrl) URL.revokeObjectURL(fontUrl)
    }
  }, [canvas.customFontAssetId])

  useLayoutEffect(() => {
    const container = containerRef.current
    const surface = surfaceRef.current
    if (!container || !surface) return

    const update = () => {
      const style = getComputedStyle(container)
      const available =
        container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const height = surface.scrollHeight
      if (!(available > 0 && height > 0)) return
      // ResizeObserver 在绘制前回调，直接同步缩放以免侧栏折叠时先画一帧旧尺寸。
      container.style.setProperty('--preview-scale', String(Math.min(1, available / canvas.width)))
      setSurfaceHeight(height)
      onHeightChange?.(height)
    }

    const observer = new ResizeObserver(update)
    observer.observe(container)
    observer.observe(surface)
    update()
    return () => observer.disconnect()
  }, [canvas.width, canvas.minHeight, onHeightChange, surfaceRef])

  useEffect(() => {
    if (!splitPreviewEnabled || !surfaceNode) {
      onSplitPlanChange?.(undefined)
      return
    }

    let frame = 0
    const update = () => {
      const plan = getSplitPagePlan(surfaceNode, exportConfig)
      setSplitPlan(plan)
      onSplitPlanChange?.({
        pages: Math.max(1, plan.groups.length),
        oversizedBlocks: plan.oversizedBlocks.length,
        pageHeight: plan.pageHeight,
      })
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }

    update()
    const resizeObserver = new ResizeObserver(schedule)
    const mutationObserver = new MutationObserver(schedule)
    resizeObserver.observe(surfaceNode)
    mutationObserver.observe(surfaceNode, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    })
    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      mutationObserver.disconnect()
    }
  }, [exportConfig, onSplitPlanChange, splitPreviewEnabled, surfaceNode])

  const backgroundUrl =
    backgroundAsset && backgroundAsset.id === canvas.backgroundAssetId
      ? backgroundAsset.url
      : undefined
  const photo = !canvas.transparent && canvas.backgroundAssetId
  const effect = effective.backgroundEffect ?? defaultBackgroundEffect
  const mask = useMemo(() => photo ? backgroundMask(effect) : undefined, [effect, photo])
  const focus = `${effect.posX}% ${effect.posY}%`
  const photoState = !photo
    ? undefined
    : backgroundAsset?.id !== photo
      ? 'loading'
      : !backgroundUrl || (effect.mode !== 'overall' && !mask) ? 'error' : 'ready'

  const fontPreset = getFontPreset(canvas.fontPreset)
  const color = effective.backgroundColor
  const framed = !canvas.transparent && effective.backdropFrame
  const framePad = framed ? Math.min(canvas.framePadding ?? 48, Math.floor(canvas.width / 5)) : 0
  // 在窄画布上优先缩小留白，让署名和正文仍有可排版的空间。
  const paddingX = Math.min(canvas.paddingX, Math.floor((canvas.width - 160) / 2) - framePad)
  const fill =
    effective.gradient !== undefined
      ? gradient(effective.gradient, effective.gradientAngle)
      : undefined
  const tint = Math.round(
    255 * (1 - (effective.gradientStrength ?? 45) / 100),
  )
    .toString(16)
    .padStart(2, '0')
  const backdrop = !canvas.transparent && fill
    ? framed ? fill : `linear-gradient(${color}${tint}, ${color}${tint}), ${fill}`
    : undefined
  const headingFont = canvas.customFontAssetId
    ? '"MarkGleam Custom", sans-serif'
    : (fontPreset.headingFont ?? theme.headingFont)
  const bodyFont = canvas.customFontAssetId
    ? '"MarkGleam Custom", sans-serif'
    : (fontPreset.bodyFont ?? theme.bodyFont)
  const windowTopPad =
    themeId === 'window'
      ? canvas.paddingY + canvas.fontSize * 1.5
      : canvas.paddingY
  const style = {
    '--theme-surface': canvas.transparent ? 'transparent' : theme.surface,
    '--theme-text': theme.text,
    '--theme-muted': theme.muted,
    '--theme-accent': theme.accent,
    '--theme-accent-soft': theme.accentSoft,
    '--theme-border': theme.border,
    '--theme-code': theme.codeBackground,
    '--theme-heading-font': headingFont,
    '--theme-body-font': bodyFont,
    '--theme-heading-weight': fontPreset.headingWeight ?? 750,
    '--content-font-size': `${canvas.fontSize}px`,
    '--content-line-height': canvas.lineHeight,
    '--signature-safe-gap': cleanExportEnabled
      ? '0px'
      : `${Math.min(52, Math.max(24, canvas.width * 0.036))}px`,
    '--canvas-radius': `${canvas.cornerRadius}px`,
    '--frame-pad': `${framePad}px`,
    '--card-surface':
      canvas.cardSurface === 'glass'
        ? `color-mix(in srgb, ${color} 80%, transparent)`
        : color,
    '--card-radius': `${Math.max(10, Math.min(28, canvas.cornerRadius))}px`,
    '--window-y': `${framePad + canvas.paddingY}px`,
    '--window-x': `${framePad + paddingX}px`,
    width: `${canvas.width}px`,
    minHeight: `${canvas.minHeight}px`,
    padding: `${framePad + windowTopPad}px ${framePad + paddingX}px ${framePad + canvas.paddingY}px`,
    backgroundColor: canvas.transparent ? 'transparent' : color,
    backgroundImage: backdrop,
  } as React.CSSProperties

  return (
    <div className="preview-container" ref={containerRef}>
      {formulaUnavailable && (
        <div className="split-preview-warning" role="alert">{t(locale, 'formulaUnavailable')}</div>
      )}
      {splitPreviewEnabled &&
        fixedPagePreview &&
        splitPlan &&
        (splitPlan.oversizedBlocks.length > 0 ||
          splitPlan.horizontalOverflow) && (
          <div className="split-preview-warning" role="status">
            {t(locale, 'oversizedContent')}
          </div>
        )}
      <div
        className="preview-spacer"
        style={{
          width: `min(100%, ${canvas.width}px)`,
          height: `calc(${surfaceHeight}px * var(--preview-scale, 1))`,
        }}
      >
        <div
          className="preview-scaler"
          style={{ transform: 'scale(var(--preview-scale, 1))', width: `${canvas.width}px` }}
        >
          <div
            ref={setSurface}
            id={surfaceId}
            className={`export-surface ${
              canvas.shadow ? 'has-shadow' : ''
            } ${fixedPagePreview ? 'fixed-page-surface' : ''}`}
            style={style}
            data-testid="export-surface"
            data-markgleam-export-surface
            data-input-kind={inputKind}
            data-theme={themeId}
            data-transparent={canvas.transparent || undefined}
            data-framed={framed || undefined}
            data-background-state={photoState}
            data-md2img-background-asset-id={
              canvas.transparent ? undefined : canvas.backgroundAssetId
            }
          >
            {photo && backgroundUrl && (
              <div
                className="surface-photo"
                aria-hidden="true"
                style={{ maskImage: mask, opacity: effect.mode === 'overall' ? effect.opacity / 100 : 1 }}
              >
                <img
                  alt=""
                  src={backgroundUrl}
                  data-md2img-asset-id={photo}
                  style={{
                    objectPosition: focus,
                    transformOrigin: focus,
                    transform: `scale(${effect.zoom / 100})`,
                  }}
                />
              </div>
            )}
            {effective.grain !== 'none' && !canvas.transparent && (
              <div
                className="surface-grain-layer"
                data-grain={effective.grain}
                aria-hidden="true"
              />
            )}
            {framed && (
              <div
                className="surface-card-plate"
                data-card-surface={canvas.cardSurface ?? 'solid'}
                aria-hidden="true"
              />
            )}
            {scopedCss && <style>{scopedCss}</style>}
            <article
              className="markdown-body"
              data-export-content
              data-render-state={markdownPluginsLoading ? 'loading' : formulaUnavailable ? 'error' : 'ready'}
            >
              {inputKind === 'markdown' && (
                <MarkdownContent
                  remarkPlugins={remarkPlugins}
                  rehypePlugins={rehypePlugins}
                  components={markdownComponents}
                  urlTransform={markdownUrlTransform}
                >
                  {markdown}
                </MarkdownContent>
              )}
              {inputKind === 'mermaid' && <MermaidBlock chart={markdown} />}
              {inputKind === 'formula' && <FormulaPreview formula={markdown} />}
              {inputKind === 'code' && (
                <CodePreview code={markdown} language={codeLanguage} />
              )}
            </article>
            {!cleanExportEnabled && (
              <ExportSignature
                config={
                  effective.customSignature
                    ? signature
                    : { ...signature, custom: false }
                }
                inputKind={inputKind}
                locale={locale}
                themeId={themeId}
                canvasWidth={canvas.width}
                contentWidth={canvas.width - (paddingX + framePad) * 2}
                backgroundColor={color}
                transparent={canvas.transparent}
              />
            )}
          </div>
          {splitPreviewEnabled && splitPlan && (
            <div
              className={`split-preview-overlay ${
                splitPlan.oversizedBlocks.length > 0 ||
                splitPlan.horizontalOverflow
                  ? 'has-warning'
                  : ''
              }`}
              style={{
                width: `${canvas.width}px`,
                height: `${surfaceHeight}px`,
                borderRadius: `${canvas.cornerRadius}px`,
              }}
              data-testid="split-preview-overlay"
              data-page-count={Math.max(1, splitPlan.groups.length)}
              data-split-mode={exportConfig.splitMode}
              aria-hidden="true"
            >
              {(splitPlan.groups.length > 0
                ? splitPlan.groups
                : [
                    {
                      start: 0,
                      end: 0,
                      height: 0,
                      startTop: canvas.paddingY,
                    },
                  ]
              ).map((group, index, groups) => {
                const hasOversizedBlock = splitPlan.oversizedBlocks.some(
                  ({ index: blockIndex }) =>
                    blockIndex >= group.start && blockIndex < group.end,
                )
                return (
                  <div
                    className={`split-preview-guide ${
                      hasOversizedBlock ? 'has-warning' : ''
                    }`}
                    style={{ top: `${Math.max(0, group.startTop)}px` }}
                    data-page={index + 1}
                    key={`${group.start}-${group.end}-${index}`}
                  >
                    <span>
                      {index + 1} / {groups.length}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

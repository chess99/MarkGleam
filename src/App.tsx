import { getConfiguredProFeatures } from './lib/proFeatures'
import { localize } from './lib/copy'
import { accountPath } from './lib/account'
import { PolicyLinks } from './components/PolicyPage'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Eye,
  FileText,
  Image as ImageIcon,
  LockKeyhole,
  Moon,
  PanelLeftClose,
  PanelRightClose,
  Settings2,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react'
import { AccountMenu } from './components/AccountMenu'
import { useAccount } from './components/AccountProvider'
import { PoweredBy } from '../saas/src/ui/PoweredBy'
import { clearReturnPath, pricingLocaleFor, homePath, pricingPath, pricingUrlWithReturn } from './config/pricing'
import pricing from './data/pricing.json'
import { EditorPane } from './components/EditorPane'
import { ExportDialog } from './components/ExportDialog'
import { GitHubReadmeImporter } from './components/GitHubReadmeImporter'
import { BrandMark } from './components/BrandMark'
import { ChangelogPage } from './components/ChangelogPage'
import { Inspector } from './components/Inspector'
import { LanguageSelect } from './components/LanguageSelect'
import { MarkdownPreview } from './components/MarkdownPreview'
import { Modal } from './components/Modal'
import { PricingPage } from './components/PricingPage'
import { ToolContext } from './components/ToolContext'
import {
  getLocalizedEditorSample,
  getLocalizedPageContent,
  getToolPagePath,
  resolveToolPage,
  toolPages,
} from './data/toolPages'
import { PRODUCT } from './config/product'
import { getToolSample } from './data/toolSamples'
import { t } from './i18n'
import { getRouteDefaults } from './lib/toolDefaults'
import { rememberToolSession, restoreToolSession } from './lib/toolSession'
import { useAppStore } from './store'
import type { MobilePane, ToastAction, ToolId } from './types'

type InfoModal = 'help' | 'privacy' | 'shortcuts' | null

interface ToastState {
  message: string
  kind: 'success' | 'error'
  action?: ToastAction
}

const shortcutItems = [
  { key: 'S', action: { 'zh-CN': '打开导出', en: 'Open export', ja: '書き出しを開く' } },
  { key: 'O', action: { 'zh-CN': '导入文件', en: 'Import a file', ja: 'ファイルを読み込む' } },
  { key: '/', action: { 'zh-CN': '打开帮助', en: 'Open help', ja: 'ヘルプを開く' } },
] as const

const BatchPane = lazy(() =>
  import('./components/BatchPane').then((module) => ({
    default: module.BatchPane,
  })),
)

function App() {
  const pricingLocale = pricingLocaleFor(window.location.pathname)
  const resolvedPage = useMemo(
    () => resolveToolPage(pricingLocale ? homePath(pricingLocale) : window.location.pathname),
    [pricingLocale],
  )
  const storedLocale = useAppStore((state) => state.locale)
  const locale =
    pricingLocale ?? (resolvedPage && window.location.pathname !== '/'
      ? resolvedPage.locale
      : storedLocale)
  const { pro } = useAccount()
  const themeId = useAppStore((state) => state.themeId)
  const signature = useAppStore((state) => state.signature)
  const proPreviewSuppressed = useAppStore(
    (state) => state.proPreviewSuppressed,
  )
  const setProPreviewSuppressed = useAppStore(
    (state) => state.setProPreviewSuppressed,
  )
  const isBatch = resolvedPage?.page.id === 'batch-markdown-to-image'
  const initializedTool = useRef<string | undefined>(undefined)
  const [batchPreview, setBatchPreview] = useState<string>()
  const draft = useAppStore((state) => state.markdown)
  const markdown = batchPreview ?? draft
  const inputKind = useAppStore((state) => state.inputKind)
  const appearance = useAppStore((state) => state.appearance)
  const canvas = useAppStore((state) => state.canvas)
  const exportConfig = useAppStore((state) => state.export)
  const configuredPro = useMemo(
    () =>
      pro
        ? []
        : getConfiguredProFeatures(
            { themeId, canvas, signature, export: exportConfig },
            { format: exportConfig.format },
          ),
    [canvas, exportConfig, pro, signature, themeId],
  )
  const hasConfiguredPro = configuredPro.length > 0
  const previewing = hasConfiguredPro && !proPreviewSuppressed
  const editorCollapsed = useAppStore((state) => state.editorCollapsed)
  const inspectorCollapsed = useAppStore((state) => state.inspectorCollapsed)
  const mobilePane = useAppStore((state) => state.mobilePane)
  const setLocale = useAppStore((state) => state.setLocale)
  const syncLocale = useAppStore((state) => state.syncLocale)
  const setToolId = useAppStore((state) => state.setToolId)
  const applyRouteDefaults = useAppStore((state) => state.applyRouteDefaults)
  const pendingSettingsUndoToken = useAppStore(
    (state) => state.pendingSettingsUndo?.token,
  )
  const discardSettingsReset = useAppStore(
    (state) => state.discardSettingsReset,
  )
  const setMarkdown = useAppStore((state) => state.setMarkdown)
  const setAppearance = useAppStore((state) => state.setAppearance)
  const toggleEditor = useAppStore((state) => state.toggleEditor)
  const toggleInspector = useAppStore((state) => state.toggleInspector)
  const setMobilePane = useAppStore((state) => state.setMobilePane)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const [exportSurface, setExportSurface] = useState<HTMLDivElement | null>(null)
  const [outputHeight, setOutputHeight] = useState(canvas.minHeight)
  const importRef = useRef<HTMLInputElement>(null)
  const helpMenuRef = useRef<HTMLDivElement>(null)
  const helpButtonRef = useRef<HTMLButtonElement>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [splitPreview, setSplitPreview] = useState<{
    pages: number
    oversizedBlocks: number
    pageHeight: number
  }>()
  const [infoModal, setInfoModal] = useState<InfoModal>(null)
  const [helpMenuOpen, setHelpMenuOpen] = useState(false)
  const [changelogOpen, setChangelogOpen] = useState(
    () => window.location.hash === '#/changelog',
  )
  const [toast, setToast] = useState<ToastState>()
  const [toastPaused, setToastPaused] = useState(false)
  const toastRef = useRef<ToastState | undefined>(undefined)
  const queuedToastRef = useRef<ToastState | undefined>(undefined)
  const previousToastResetTokenRef = useRef<number | undefined>(undefined)
  const darkAppearance = appearance === 'dark'

  const stats = useMemo(() => {
    const plain = markdown
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#>*_`[\]()|-]/g, ' ')
      .trim()
    const cjk = plain.match(/[\u3400-\u9fff]/g)?.length ?? 0
    const words = plain
      .replace(/[\u3400-\u9fff]/g, ' ')
      .split(/\s+/)
      .filter(Boolean).length
    return {
      words: cjk + words,
      lines: markdown.split('\n').length,
    }
  }, [markdown])

  const advanceToast = useCallback(() => {
    const nextToast = queuedToastRef.current
    queuedToastRef.current = undefined
    toastRef.current = nextToast
    setToastPaused(false)
    setToast(nextToast)
  }, [])

  const showToast = useCallback(
    (
      message: string,
      kind: 'success' | 'error' = 'success',
      action?: ToastAction,
    ) => {
      const nextToast = { message, kind, action }
      const currentResetToken = toastRef.current?.action?.resetToken
      const activeResetToken =
        useAppStore.getState().pendingSettingsUndo?.token

      if (
        !action &&
        currentResetToken !== undefined &&
        currentResetToken === activeResetToken
      ) {
        queuedToastRef.current = nextToast
        return
      }

      queuedToastRef.current = undefined
      toastRef.current = nextToast
      setToastPaused(false)
      setToast(nextToast)
    },
    [],
  )

  useLayoutEffect(() => {
    document.documentElement.lang = locale
    if (storedLocale !== locale) syncLocale(locale)
  }, [locale, storedLocale, syncLocale])

  useEffect(() => {
    if (!resolvedPage || window.location.pathname !== '/') return
    const expectedPath = getToolPagePath(resolvedPage.page, locale)
    if (expectedPath !== '/') {
      window.location.replace(`${expectedPath}${window.location.hash}`)
    }
  }, [locale, resolvedPage])

  useLayoutEffect(() => {
    if (changelogOpen) {
      document.title = t(locale, 'changelogTitle')
      return
    }
    if (pricingLocale) {
      document.title = pricing.title[locale]
      document.querySelector('meta[name="description"]')?.setAttribute('content', pricing.description[locale])
      document.querySelector('meta[name="robots"]')?.setAttribute(
        'content',
        'index,follow,max-image-preview:large',
      )
      document.querySelector('link[rel="canonical"]')?.setAttribute(
        'href',
        PRODUCT.origin + pricingPath(pricingLocale),
      )
      return
    }
    if (!resolvedPage) {
      applyRouteDefaults()
      document.title =
        locale === 'zh-CN'
          ? `页面不存在 · ${PRODUCT.name}`
          : locale === 'ja'
            ? `ページが見つかりません · ${PRODUCT.name}`
            : `Page not found · ${PRODUCT.name}`
      document.querySelector('meta[name="robots"]')?.setAttribute('content', 'noindex,follow')
      return
    }

    const { page } = resolvedPage
    const copy = getLocalizedPageContent(page, locale)
    const editorSample = getLocalizedEditorSample(page, locale)
    if (initializedTool.current !== page.id) {
      initializedTool.current = page.id
      setToolId(page.id as ToolId)
      applyRouteDefaults(
        page.id === 'visual-workspace'
          ? undefined
          : getRouteDefaults(page.defaults),
      )
      restoreToolSession()
    }
    const currentState = useAppStore.getState()
    const knownSamples = new Set([
      getToolSample(currentState.inputKind),
      ...toolPages.flatMap((candidate) => [
        candidate.sample['zh-CN'],
        candidate.sample.en,
        candidate.sample.ja,
      ]),
    ])
    if (knownSamples.has(currentState.markdown)) setMarkdown(editorSample)

    document.title = copy.title
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', copy.description)
    document
      .querySelector('meta[name="robots"]')
      ?.setAttribute('content', 'index,follow,max-image-preview:large')
    document
      .querySelector('link[rel="canonical"]')
      ?.setAttribute(
        'href',
        `${PRODUCT.origin}${getToolPagePath(resolvedPage.page, locale)}`,
      )
  }, [
    applyRouteDefaults,
    changelogOpen,
    locale,
    pricingLocale,
    resolvedPage,
    setMarkdown,
    setToolId,
  ])

  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance
  }, [appearance])

  useEffect(() => {
    if (pricingLocale || !resolvedPage) return
    clearReturnPath()
    window.addEventListener('pageshow', clearReturnPath)
    window.addEventListener('pagehide', rememberToolSession)
    return () => {
      window.removeEventListener('pageshow', clearReturnPath)
      window.removeEventListener('pagehide', rememberToolSession)
    }
  }, [pricingLocale, resolvedPage])

  useEffect(() => {
    const syncRoute = () => {
      setChangelogOpen(window.location.hash === '#/changelog')
    }
    window.addEventListener('hashchange', syncRoute)
    return () => window.removeEventListener('hashchange', syncRoute)
  }, [])

  useEffect(() => {
    if (!toast || toastPaused) return
    const timeout = setTimeout(
      advanceToast,
      toast.action ? 8000 : 3600,
    )
    return () => clearTimeout(timeout)
  }, [advanceToast, toast, toastPaused])

  const visibleResetToken = toast?.action?.resetToken

  useEffect(() => {
    const previousToken = previousToastResetTokenRef.current
    if (
      previousToken !== undefined &&
      previousToken !== visibleResetToken
    ) {
      discardSettingsReset(previousToken)
    }
    previousToastResetTokenRef.current = visibleResetToken
  }, [discardSettingsReset, visibleResetToken])

  useEffect(() => {
    if (
      visibleResetToken !== undefined &&
      visibleResetToken !== pendingSettingsUndoToken
    ) {
      const timeout = window.setTimeout(() => {
        if (
          toastRef.current?.action?.resetToken === visibleResetToken
        ) {
          advanceToast()
        }
      }, 0)
      return () => window.clearTimeout(timeout)
    }
  }, [advanceToast, pendingSettingsUndoToken, visibleResetToken])

  useEffect(() => {
    if (!helpMenuOpen) return
    const dismiss = (event: PointerEvent) => {
      if (!helpMenuRef.current?.contains(event.target as Node)) {
        setHelpMenuOpen(false)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setHelpMenuOpen(false)
      helpButtonRef.current?.focus()
    }
    document.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [helpMenuOpen])

  useEffect(() => {
    if (pricingLocale || changelogOpen || !resolvedPage) return
    const handleShortcut = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey
      if (!modifier || event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return
      if (document.querySelector('[role="dialog"]')) {
        if (['s', 'o', '/'].includes(event.key.toLowerCase())) event.preventDefault()
        return
      }

      if (event.key.toLowerCase() === 's') {
        event.preventDefault()
        setExportOpen(true)
      }
      if (event.key.toLowerCase() === 'o' && inputKind === 'markdown') {
        event.preventDefault()
        importRef.current?.click()
      }
      if (event.key === '/') {
        event.preventDefault()
        setInfoModal('help')
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [changelogOpen, inputKind, pricingLocale, resolvedPage])

  const openExport = () => {
    if (!exportSurface) return
    setExportOpen(true)
  }

  const replaceDraft = (next: string) => {
    const previous = useAppStore.getState().markdown
    if (next === previous) return
    setMarkdown(next)
    if (!previous) return
    const l = localize(locale)
    const message = next ? l('已替换当前内容', 'Content replaced', '内容を置き換えました') : l('已清空', 'Cleared', 'クリアしました')
    showToast(message, 'success', {
      label: t(locale, 'undo'),
      onClick: () => {
        if (useAppStore.getState().markdown !== next) {
          showToast(localize(locale)('内容已编辑，保留最新版本。', 'New edits kept.', '編集後の内容を保持しました。'))
          return
        }
        setMarkdown(previous)
        advanceToast()
      },
    })
  }

  const changeLocale = (nextLocale: typeof locale) => {
    setLocale(nextLocale)
    if (!resolvedPage) return
    const nextPath = getToolPagePath(resolvedPage.page, nextLocale)
    if (nextPath !== window.location.pathname) {
      window.location.assign(`${nextPath}${window.location.hash}`)
    }
  }

  const editorLabel =
    inputKind === 'mermaid'
      ? 'Mermaid'
      : inputKind === 'formula'
        ? locale === 'zh-CN'
          ? '公式'
          : locale === 'ja'
            ? '数式'
            : 'Formula'
        : inputKind === 'code'
          ? locale === 'zh-CN'
            ? '代码'
            : locale === 'ja'
              ? 'コード'
              : 'Code'
          : resolvedPage?.page.id === 'batch-markdown-to-image'
            ? locale === 'zh-CN'
              ? '文件'
              : locale === 'ja'
                ? 'ファイル'
                : 'Files'
            : t(locale, 'markdown')

  const mobileTabs: {
    id: MobilePane
    label: string
    icon: typeof FileText
  }[] = [
    { id: 'editor', label: editorLabel, icon: FileText },
    { id: 'preview', label: t(locale, 'preview'), icon: Eye },
    { id: 'settings', label: t(locale, 'settings'), icon: Settings2 },
  ]

  if (changelogOpen) {
    return (
      <ChangelogPage
        locale={locale}
        onLocaleChange={changeLocale}
        onBack={() => {
          window.location.hash = ''
        }}
      />
    )
  }

  if (pricingLocale) {
    return (
      <PricingPage
        locale={locale}
        onLocaleChange={(nextLocale) => {
          setLocale(nextLocale)
          window.location.assign(pricingPath(nextLocale))
        }}
      />
    )
  }

  if (!resolvedPage) {
    return (
      <main className="not-found-page">
        <ImageIcon size={38} />
        <h1>
          {locale === 'zh-CN'
            ? '这个页面不存在'
            : locale === 'ja'
              ? 'このページは存在しません'
              : 'This page does not exist'}
        </h1>
        <p>
          {locale === 'zh-CN'
            ? '地址可能已变更。返回 Markdown 转图片工具继续使用。'
            : locale === 'ja'
              ? 'アドレスが変更された可能性があります。Markdown 画像変換ツールへ戻ってください。'
              : 'The address may have changed. Return to the Markdown to image tool.'}
        </p>
        <a href={getToolPagePath(toolPages[0], locale)}>
          {locale === 'zh-CN'
            ? '返回首页'
            : locale === 'ja'
              ? 'ホームへ戻る'
              : `Back to ${PRODUCT.name}`}
        </a>
      </main>
    )
  }

  const currentPageCopy = getLocalizedPageContent(resolvedPage.page, locale)
  const splitPreviewActive = exportConfig.format === 'split-zip'
  const splitPreviewLabel =
    splitPreviewActive && splitPreview
      ? exportConfig.splitMode === 'fixed'
        ? `${t(locale, 'estimatedPages')} ${splitPreview.pages} · ${t(locale, 'fixedPageSize')} ${canvas.width * exportConfig.scale} × ${splitPreview.pageHeight * exportConfig.scale}px`
        : `${t(locale, 'estimatedParts')} ${splitPreview.pages} · ${canvas.width * exportConfig.scale} × ≤${splitPreview.pageHeight * exportConfig.scale}px`
      : undefined

  return (
    <div className="app-shell" data-appearance={appearance}>
      <header className="topbar">
        <a
          className="brand"
          href={getToolPagePath(toolPages[0], locale)}
        >
          <BrandMark />
          <div className="brand-title">
            <span>{PRODUCT.name}</span>
            <span className="sr-only">
              {locale === 'zh-CN'
                ? '结构化内容视觉工作台'
                : locale === 'ja'
                  ? '構造化コンテンツのビジュアルワークスペース'
                  : 'Structured content visual workspace'}
            </span>
          </div>
          <span className="brand-tagline">
            <ShieldCheck size={14} />
            {t(locale, 'tagline')}
          </span>
        </a>

        <div className="topbar-actions">
          <button
            className="icon-button desktop-panel-toggle"
            type="button"
            aria-label={`${editorCollapsed ? t(locale, 'expand') : t(locale, 'collapse')} ${editorLabel}`}
            title={`${editorCollapsed ? t(locale, 'expand') : t(locale, 'collapse')} ${editorLabel}`}
            onClick={toggleEditor}
          >
            <PanelLeftClose size={18} />
          </button>
          <button
            className="icon-button desktop-panel-toggle"
            type="button"
            aria-label={`${inspectorCollapsed ? t(locale, 'expand') : t(locale, 'collapse')} ${t(locale, 'settings')}`}
            title={`${inspectorCollapsed ? t(locale, 'expand') : t(locale, 'collapse')} ${t(locale, 'settings')}`}
            onClick={toggleInspector}
          >
            <PanelRightClose size={18} />
          </button>
          <LanguageSelect locale={locale} onChange={changeLocale} />
          <button
            className="icon-button"
            type="button"
            aria-label={
              darkAppearance
                ? t(locale, 'lightTheme')
                : t(locale, 'darkTheme')
            }
            aria-pressed={darkAppearance}
            onClick={() => setAppearance(darkAppearance ? 'light' : 'dark')}
          >
            {darkAppearance ? (
              <Sun size={18} />
            ) : (
              <Moon size={18} />
            )}
          </button>
          <div className="menu-anchor" ref={helpMenuRef}>
            <button
              ref={helpButtonRef}
              className="icon-button"
              type="button"
              aria-label={t(locale, 'help')}
              aria-expanded={helpMenuOpen}
              onClick={() => setHelpMenuOpen((open) => !open)}
            >
              <CircleHelp size={18} />
            </button>
            {helpMenuOpen && (
              <div className="mini-menu help-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    helpButtonRef.current?.focus()
                    setInfoModal('help')
                    setHelpMenuOpen(false)
                  }}
                >
                  <BookOpen size={15} /> {t(locale, 'help')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    helpButtonRef.current?.focus()
                    setInfoModal('privacy')
                    setHelpMenuOpen(false)
                  }}
                >
                  <LockKeyhole size={15} /> {t(locale, 'privacy')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    helpButtonRef.current?.focus()
                    setInfoModal('shortcuts')
                    setHelpMenuOpen(false)
                  }}
                >
                  <span className="shortcut-glyph">⌘</span>
                  {t(locale, 'shortcuts')}
                </button>
              </div>
            )}
          </div>
          <a
            className="pricing-link"
            target={isBatch ? '_blank' : undefined}
            rel="noopener"
            href={
              pro
                ? accountPath(locale, '/settings/billing')
                : pricingUrlWithReturn(locale, window.location.pathname)
            }
            aria-label={pro ? localize(locale)('PRO 会员与账单', 'PRO membership and billing', 'PRO 会員とお支払い') : undefined}
          >
            PRO
          </a>
          <AccountMenu />
          <button className="primary-button top-export" type="button" onClick={openExport}>
            <ImageIcon size={17} />
            {t(locale, 'export')}
          </button>
        </div>
      </header>

      <ToolContext resolved={{ ...resolvedPage, locale }}>
        {resolvedPage.page.id === 'github-readme-to-image' && (
          <GitHubReadmeImporter
            locale={locale}
            initialUrl={getLocalizedPageContent(resolvedPage.page, locale).sample}
            onImported={replaceDraft}
            onToast={(message, kind) => { if (kind === 'error') showToast(message, kind) }}
          />
        )}
      </ToolContext>

      <main
        className={`workspace ${editorCollapsed ? 'editor-collapsed' : ''} ${
          inspectorCollapsed ? 'inspector-collapsed' : ''
        } mobile-${mobilePane}`}
      >
        {isBatch ? (
          <Suspense
            fallback={
              <section className="pane editor-pane" aria-busy="true" aria-label={editorLabel}>
                <div className="desktop-editor-loading">
                  <span className="desktop-editor-loading-bar" aria-hidden="true" />
                </div>
              </section>
            }
          >
            <BatchPane
              locale={locale}
              inputRef={importRef}
              onPreview={setBatchPreview}
              onToast={showToast}
            />
          </Suspense>
        ) : (
          <EditorPane
            inputRef={importRef}
            sample={getLocalizedEditorSample(resolvedPage.page, locale)}
            onReplace={replaceDraft}
            onToast={showToast}
          />
        )}

        {editorCollapsed && (
          <button
            className="collapsed-rail rail-left"
            type="button"
            onClick={toggleEditor}
          >
            <ChevronRight size={16} />
            <span>{editorLabel}</span>
          </button>
        )}

        <section className="pane preview-pane" aria-label={t(locale, 'preview')}>
          <header className="pane-header">
            <div className="pane-title">
              <span className="pane-icon pane-icon-green" aria-hidden="true">
                <Eye size={17} />
              </span>
              <span>{t(locale, 'preview')}</span>
            </div>
            {hasConfiguredPro && (
              previewing ? (
                <button
                  type="button"
                  className="end-preview"
                  onClick={() => setProPreviewSuppressed(true)}
                >
                  {localize(locale)('隐藏 PRO 效果', 'Hide PRO preview', 'PRO プレビューを隠す')}
                  <X size={13} />
                </button>
              ) : (
                <button
                  type="button"
                  className="resume-preview"
                  onClick={() => setProPreviewSuppressed(false)}
                >
                  {localize(locale)('恢复 PRO 预览', 'Show PRO preview', 'PRO プレビューを表示')}
                </button>
              )
            )}
            <div className="preview-meta">
              <span data-testid="preview-output-summary">
                {splitPreviewLabel ??
                  `${canvas.width} × ${Math.max(canvas.minHeight, outputHeight)}px`}
              </span>
            </div>
          </header>
          <MarkdownPreview
            source={batchPreview}
            surfaceRef={surfaceRef}
            onSurfaceReady={setExportSurface}
            onHeightChange={setOutputHeight}
            onSplitPlanChange={setSplitPreview}
          />
        </section>

        {inspectorCollapsed && (
          <button
            className="collapsed-rail rail-right"
            type="button"
            onClick={toggleInspector}
          >
            <ChevronLeft size={16} />
            <span>{t(locale, 'settings')}</span>
          </button>
        )}

        <Inspector
          onOpenExport={openExport}
          onToast={showToast}
          toolName={resolvedPage.page.id === 'visual-workspace' ? undefined : currentPageCopy.h1}
        />
      </main>

      <footer className="statusbar">
        <div>
          <span>
            {t(locale, 'words')} <b>{stats.words}</b>
          </span>
          <span>
            {t(locale, 'lines')} <b>{stats.lines}</b>
          </span>
          <PoweredBy className="powered-by" />
        </div>
        <div className="status-output">
          <ImageIcon size={14} />
          {t(locale, 'output')}{' '}
          {splitPreviewLabel ??
            `${canvas.width} × ${canvas.minHeight}+ px`}
        </div>
        <div className="saved-status">
          {isBatch
            ? localize(locale)('文件仅在当前标签页保留', 'Files stay in this tab only', 'ファイルはこのタブのみに保持されます')
            : <><CheckCircle2 size={15} />{t(locale, 'saved')}</>}
        </div>
      </footer>

      <nav className="mobile-nav" aria-label={t(locale, 'settings')}>
        <div className="mobile-pane-switcher">
          {mobileTabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={mobilePane === id ? 'active' : ''}
              aria-pressed={mobilePane === id}
              onClick={() => setMobilePane(id)}
            >
              <Icon size={19} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="mobile-export"
          aria-label={t(locale, 'export')}
          onClick={openExport}
        >
          <ImageIcon size={21} />
          <span>{t(locale, 'export')}</span>
        </button>
      </nav>

      {exportOpen && exportSurface && (
        <ExportDialog
          source={batchPreview}
          surface={exportSurface}
          onClose={() => setExportOpen(false)}
          onToast={showToast}
        />
      )}

      {infoModal && (
        <Modal
          title={t(locale, `${infoModal}Title` as 'helpTitle')}
          onClose={() => setInfoModal(null)}
          closeLabel={t(locale, 'close')}
          compact
        >
          <div className="info-copy">
            {infoModal === 'help' ? (
              <>
                <ol>{currentPageCopy.steps.map(step => <li key={step}>{step}</li>)}</ol>
                <section className="context-help-note">
                  <span>
                    {locale === 'zh-CN'
                      ? '当前工具'
                      : locale === 'ja'
                        ? '現在のツール'
                        : 'Current tool'}
                  </span>
                  <strong>{currentPageCopy.h1}</strong>
                  <p>{currentPageCopy.limitations}</p>
                </section>
                {inputKind === 'markdown' && !isBatch && <ul>
                  <li>
                    {locale === 'zh-CN'
                      ? '需要强制分页时，请单独一行输入 <!-- pagebreak -->；--- 会保留为普通分隔线。'
                      : locale === 'ja'
                        ? '強制改ページには <!-- pagebreak --> を単独の行に置いてください。--- は通常の区切り線として残ります。'
                        : 'Use <!-- pagebreak --> on its own line to force a page break; --- remains a thematic break.'}
                  </li>
                </ul>}
              </>
            ) : infoModal === 'shortcuts' ? (
              <div className="shortcut-list" role="list">
                {shortcutItems.filter(item => item.key !== 'O' || inputKind === 'markdown').map((item) => (
                  <div className="shortcut-row" role="listitem" key={item.key}>
                    <span className="shortcut-combo">
                      <kbd>Ctrl / ⌘</kbd>
                      <span>+</span>
                      <kbd>{item.key}</kbd>
                    </span>
                    <span className="shortcut-action">{item.action[locale]}</span>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <p>{t(locale, `${infoModal}Body` as 'helpBody')}</p>
                <PolicyLinks locale={locale} />
              </>
            )}
          </div>
        </Modal>
      )}

      {toast && (
        <div
          className={`toast toast-${toast.kind}`}
          onMouseEnter={() => setToastPaused(true)}
          onMouseLeave={() => setToastPaused(false)}
          onFocusCapture={() => setToastPaused(true)}
          onBlurCapture={() => setToastPaused(false)}
        >
          <div
            className="toast-live"
            role={toast.kind === 'error' ? 'alert' : 'status'}
            aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
            aria-atomic="true"
          >
            {toast.kind === 'success' ? <CheckCircle2 size={17} /> : null}
            <span>{toast.message}</span>
          </div>
          <div className="toast-controls">
            {toast.action && (
              <button
                className="toast-action"
                type="button"
                onClick={toast.action.onClick}
              >
                {toast.action.label}
              </button>
            )}
            <button
              className="toast-dismiss"
              type="button"
              aria-label={t(locale, 'dismiss')}
              onClick={advanceToast}
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default App

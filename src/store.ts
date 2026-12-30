import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { sampleMarkdown } from './data/sample'
import { createToolDrafts } from './data/toolSamples'
import { getTheme, isCreatorTheme } from './data/themes'
import { suggestFilename } from './lib/filename'
import { detectSystemLocale } from './lib/locale'
import { rememberAppearance, rememberLocale } from './lib/preferences'
import {
  getToolInputKind,
  switchToolInput,
} from './lib/toolInput'
import type {
  Appearance,
  CanvasConfig,
  DocumentState,
  ExportConfig,
  InputKind,
  InspectorTab,
  Locale,
  MobilePane,
  RouteDefaults,
  SignatureConfig,
  ToolId,
  ThemeId,
} from './types'

type PersistedDocumentState = Pick<
  DocumentState,
  | 'markdown'
  | 'inputKind'
  | 'drafts'
  | 'codeLanguage'
  | 'appearance'
  | 'themeId'
  | 'canvas'
  | 'signature'
  | 'export'
  | 'customCss'
  | 'editorCollapsed'
  | 'inspectorCollapsed'
>

type PersistedAppState = PersistedDocumentState & {
  localePreference: Locale | null
  freeThemeId: ThemeId
  freeRemoveWatermark: boolean
  proPreviewSuppressed: boolean
}

interface RouteDefaultsSnapshot {
  toolId: ToolId
  defaults: RouteDefaults
  canvas: CanvasConfig
  export: ExportConfig
  codeLanguage: string
  inspectorTab: InspectorTab
  canvasKeys: (keyof CanvasConfig)[]
  exportKeys: (keyof ExportConfig)[]
  codeLanguageOverridden: boolean
  inspectorTabOverridden: boolean
}

interface ResettableSettingsSnapshot {
  themeId: ThemeId
  freeThemeId: ThemeId
  freeRemoveWatermark: boolean
  proPreviewSuppressed: boolean
  canvas: CanvasConfig
  signature: SignatureConfig
  export: ExportConfig
  customCss: string
  routeDefaultsSnapshot: RouteDefaultsSnapshot | null
}

interface PendingSettingsUndoBase {
  token: number
  toolId: ToolId
  before: ResettableSettingsSnapshot
}

type PendingSettingsUndo =
  | (PendingSettingsUndoBase & {
      kind: 'recommendation'
    })
  | (PendingSettingsUndoBase & {
      kind: 'full-reset'
      after: ResettableSettingsSnapshot
    })

let nextSettingsUndoToken = 1

const keysOf = <Value extends object>(patch?: Partial<Value>) =>
  patch ? (Object.keys(patch) as (keyof Value)[]) : []

const restoreOverriddenKeys = <Value extends object>(
  current: Value,
  original: Value,
  keys: readonly (keyof Value)[],
) =>
  keys.reduce<Value>(
    (restored, key) => ({ ...restored, [key]: original[key] }),
    current,
  )

const cloneRouteDefaults = (defaults: RouteDefaults): RouteDefaults => ({
  canvas: defaults.canvas ? { ...defaults.canvas } : undefined,
  export: defaults.export ? { ...defaults.export } : undefined,
  codeLanguage: defaults.codeLanguage,
  inspectorTab: defaults.inspectorTab,
})

const cloneRouteDefaultsSnapshot = (
  snapshot: RouteDefaultsSnapshot | null,
): RouteDefaultsSnapshot | null =>
  snapshot
    ? {
        ...snapshot,
        defaults: cloneRouteDefaults(snapshot.defaults),
        canvas: { ...snapshot.canvas },
        export: { ...snapshot.export },
        canvasKeys: [...snapshot.canvasKeys],
        exportKeys: [...snapshot.exportKeys],
      }
    : null

const captureResettableSettings = (state: {
  themeId: ThemeId
  freeThemeId: ThemeId
  freeRemoveWatermark: boolean
  proPreviewSuppressed: boolean
  canvas: CanvasConfig
  signature: SignatureConfig
  export: ExportConfig
  customCss: string
  routeDefaultsSnapshot: RouteDefaultsSnapshot | null
}): ResettableSettingsSnapshot => ({
  themeId: state.themeId,
  freeThemeId: state.freeThemeId,
  freeRemoveWatermark: state.freeRemoveWatermark,
  proPreviewSuppressed: state.proPreviewSuppressed,
  canvas: { ...state.canvas },
  signature: { ...state.signature },
  export: { ...state.export },
  customCss: state.customCss,
  routeDefaultsSnapshot: cloneRouteDefaultsSnapshot(
    state.routeDefaultsSnapshot,
  ),
})

const hasSameResettableSettings = (
  state: ResettableSettingsSnapshot,
  expected: ResettableSettingsSnapshot,
) =>
  state.themeId === expected.themeId &&
  state.freeThemeId === expected.freeThemeId &&
  state.freeRemoveWatermark === expected.freeRemoveWatermark &&
  state.proPreviewSuppressed === expected.proPreviewSuppressed &&
  state.canvas === expected.canvas &&
  state.signature === expected.signature &&
  state.export === expected.export &&
  state.customCss === expected.customCss &&
  state.routeDefaultsSnapshot === expected.routeDefaultsSnapshot

const patchDiffers = <Value extends object>(
  current: Value,
  patch?: Partial<Value>,
) =>
  patch
    ? Object.entries(patch).some(
        ([key, value]) =>
          (current as Record<string, unknown>)[key] !== value,
      )
    : false

export const defaultCanvas: CanvasConfig = {
  preset: 'auto',
  width: 1080,
  minHeight: 720,
  paddingX: 72,
  paddingY: 72,
  fontSize: 28,
  lineHeight: 1.75,
  cornerRadius: 18,
  shadow: true,
  transparent: false,
  backgroundColor: getTheme('paper').surface,
}

export const defaultExport: ExportConfig = {
  format: 'png',
  removeWatermark: false,
  scale: 2,
  quality: 0.92,
  filename: 'markgleam',
  pdfSize: 'a4',
  pdfOrientation: 'portrait',
  pdfMargin: 12,
  pdfHeader: '',
  pdfFooter: '',
  pdfPageNumbers: true,
  splitMode: 'compact',
  splitHeight: 4096,
}

export const defaultSignature: SignatureConfig = {
  style: 'minimal',
  tone: 'subtle',
}

export const defaultDocumentState: DocumentState = {
  toolId: 'visual-workspace',
  inputKind: 'markdown',
  drafts: createToolDrafts(),
  markdown: sampleMarkdown,
  codeLanguage: 'typescript',
  locale: detectSystemLocale(),
  appearance: 'light',
  themeId: 'paper',
  canvas: defaultCanvas,
  signature: defaultSignature,
  export: defaultExport,
  customCss: '',
  editorCollapsed: false,
  inspectorCollapsed: false,
  mobilePane: 'preview',
  inspectorTab: 'theme',
}

interface AppStore extends DocumentState {
  localePreference: Locale | null
  freeThemeId: ThemeId
  freeRemoveWatermark: boolean
  proPreviewSuppressed: boolean
  routeDefaultsSnapshot: RouteDefaultsSnapshot | null
  pendingSettingsUndo: PendingSettingsUndo | null
  setToolId: (toolId: ToolId) => void
  applyRouteDefaults: (defaults?: RouteDefaults) => void
  restoreToolRecommendations: () => number | undefined
  resetAllSettings: () => number
  undoSettingsReset: (token: number) => boolean
  discardSettingsReset: (token: number) => void
  setInputKind: (inputKind: InputKind) => void
  setMarkdown: (markdown: string) => void
  setCodeLanguage: (codeLanguage: string) => void
  setLocale: (locale: Locale) => void
  syncLocale: (locale: Locale) => void
  setAppearance: (appearance: Appearance) => void
  setThemeId: (themeId: ThemeId) => void
  setProPreviewSuppressed: (suppressed: boolean) => void
  updateCanvas: (patch: Partial<CanvasConfig>) => void
  updateSignature: (patch: Partial<SignatureConfig>) => void
  setSignatureMode: (
    mode: 'brand' | 'none' | 'custom',
    defaultName?: string,
  ) => void
  updateExport: (patch: Partial<ExportConfig>) => void
  setRemoveWatermark: (enabled: boolean) => void
  setCustomCss: (customCss: string) => void
  toggleEditor: () => void
  toggleInspector: () => void
  setMobilePane: (mobilePane: MobilePane) => void
  setInspectorTab: (inspectorTab: InspectorTab) => void
}

export const useAppStore = create<AppStore>()(
  persist(
    (set) => ({
      ...defaultDocumentState,
      localePreference: null,
      freeThemeId: 'paper',
      freeRemoveWatermark: false,
      proPreviewSuppressed: false,
      routeDefaultsSnapshot: null,
      pendingSettingsUndo: null,
      setToolId: (toolId) =>
        set((state) => ({
          toolId,
          pendingSettingsUndo: null,
          ...switchToolInput(state, getToolInputKind(toolId)),
        })),
      applyRouteDefaults: (defaults) =>
        set((state) => {
          const snapshot = state.routeDefaultsSnapshot
          const baseCanvas = snapshot
            ? restoreOverriddenKeys(
                state.canvas,
                snapshot.canvas,
                snapshot.canvasKeys,
              )
            : state.canvas
          const baseExport = snapshot
            ? restoreOverriddenKeys(
                state.export,
                snapshot.export,
                snapshot.exportKeys,
              )
            : state.export
          const baseCodeLanguage =
            snapshot?.codeLanguageOverridden
              ? snapshot.codeLanguage
              : state.codeLanguage
          const baseInspectorTab =
            snapshot?.inspectorTabOverridden
              ? snapshot.inspectorTab
              : state.inspectorTab

          if (!defaults) {
            if (!snapshot) {
              return state.pendingSettingsUndo
                ? { pendingSettingsUndo: null }
                : state
            }
            return {
              canvas: baseCanvas,
              export: baseExport,
              codeLanguage: baseCodeLanguage,
              inspectorTab: baseInspectorTab,
              routeDefaultsSnapshot: null,
              pendingSettingsUndo: null,
            }
          }

          const canvasKeys = keysOf(defaults.canvas)
          const exportKeys = keysOf(defaults.export)
          const codeLanguageOverridden =
            defaults.codeLanguage !== undefined
          const inspectorTabOverridden =
            defaults.inspectorTab !== undefined

          return {
            canvas: { ...baseCanvas, ...defaults.canvas },
            export: { ...baseExport, ...defaults.export },
            codeLanguage: defaults.codeLanguage ?? baseCodeLanguage,
            inspectorTab: defaults.inspectorTab ?? baseInspectorTab,
            routeDefaultsSnapshot: {
              toolId: state.toolId,
              defaults: cloneRouteDefaults(defaults),
              canvas: baseCanvas,
              export: baseExport,
              codeLanguage: baseCodeLanguage,
              inspectorTab: baseInspectorTab,
              canvasKeys,
              exportKeys,
              codeLanguageOverridden,
              inspectorTabOverridden,
            },
            pendingSettingsUndo: null,
          }
        }),
      restoreToolRecommendations: () => {
        let token: number | undefined
        set((state) => {
          const snapshot = state.routeDefaultsSnapshot
          if (!snapshot || snapshot.toolId !== state.toolId) return state
          if (
            !patchDiffers(state.canvas, snapshot.defaults.canvas) &&
            !patchDiffers(state.export, snapshot.defaults.export)
          ) {
            return state
          }

          token = nextSettingsUndoToken
          nextSettingsUndoToken += 1
          return {
            canvas: { ...state.canvas, ...snapshot.defaults.canvas },
            export: { ...state.export, ...snapshot.defaults.export },
            pendingSettingsUndo: {
              kind: 'recommendation',
              token,
              toolId: state.toolId,
              before: captureResettableSettings(state),
            },
          }
        })
        return token
      },
      resetAllSettings: () => {
        let token = 0
        set((state) => {
          const pending = state.pendingSettingsUndo
          if (
            pending?.kind === 'full-reset' &&
            pending.toolId === state.toolId &&
            hasSameResettableSettings(state, pending.after)
          ) {
            token = pending.token
            return state
          }

          token = nextSettingsUndoToken
          nextSettingsUndoToken += 1
          const baseCanvas = { ...defaultCanvas }
          const baseExport = {
            ...defaultExport,
            filename: suggestFilename(state.markdown),
            removeWatermark: state.export.removeWatermark,
          }
          const activeSnapshot =
            state.routeDefaultsSnapshot?.toolId === state.toolId
              ? state.routeDefaultsSnapshot
              : null
          const defaults = activeSnapshot?.defaults
          const nextCanvas = { ...baseCanvas, ...defaults?.canvas }
          const nextSignature = state.signature.custom ? { ...state.signature } : { ...state.signature, ...defaultSignature }
          const nextExport = { ...baseExport, ...defaults?.export }
          const nextRouteDefaultsSnapshot = activeSnapshot
            ? {
                ...cloneRouteDefaultsSnapshot(activeSnapshot)!,
                canvas: baseCanvas,
                export: baseExport,
              }
            : null
          const after: ResettableSettingsSnapshot = {
            themeId: defaultDocumentState.themeId,
            freeThemeId: defaultDocumentState.themeId,
            freeRemoveWatermark: state.signature.custom ? state.freeRemoveWatermark : state.export.removeWatermark,
            proPreviewSuppressed: false,
            canvas: nextCanvas,
            signature: nextSignature,
            export: nextExport,
            customCss: '',
            routeDefaultsSnapshot: nextRouteDefaultsSnapshot,
          }

          return {
            ...after,
            pendingSettingsUndo: {
              kind: 'full-reset',
              token,
              toolId: state.toolId,
              before: captureResettableSettings(state),
              after,
            },
          }
        })
        return token
      },
      undoSettingsReset: (token) => {
        let restored = false
        set((state) => {
          const pending = state.pendingSettingsUndo
          if (
            !pending ||
            pending.token !== token ||
            pending.toolId !== state.toolId
          ) {
            return state
          }
          restored = true
          return {
            ...pending.before,
            canvas: { ...pending.before.canvas },
            signature: { ...pending.before.signature },
            export: { ...pending.before.export },
            routeDefaultsSnapshot: cloneRouteDefaultsSnapshot(
              pending.before.routeDefaultsSnapshot,
            ),
            pendingSettingsUndo: null,
          }
        })
        return restored
      },
      discardSettingsReset: (token) =>
        set((state) =>
          state.pendingSettingsUndo?.token === token
            ? { pendingSettingsUndo: null }
            : state,
        ),
      setInputKind: (inputKind) =>
        set((state) => ({
          ...switchToolInput(state, inputKind),
          pendingSettingsUndo: null,
        })),
      setMarkdown: (markdown) =>
        set((state) => {
          const currentSuggestion = suggestFilename(state.markdown)
          const shouldRefreshFilename =
            !state.export.filename.trim() ||
            state.export.filename === 'md2img' ||
            state.export.filename === 'markgleam' ||
            state.export.filename === currentSuggestion
          return {
            markdown,
            drafts: {
              ...state.drafts,
              [state.inputKind]: markdown,
            },
            export: shouldRefreshFilename
              ? { ...state.export, filename: suggestFilename(markdown) }
              : state.export,
            pendingSettingsUndo: null,
          }
        }),
      setCodeLanguage: (codeLanguage) => set({ codeLanguage }),
      setLocale: (locale) => {
        rememberLocale(locale)
        set({ locale, localePreference: locale })
      },
      syncLocale: (locale) => set({ locale }),
      setAppearance: (appearance) => {
        rememberAppearance(appearance)
        set({ appearance })
      },
      setThemeId: (themeId) =>
        set((state) => {
          const isCreator = isCreatorTheme(themeId)
          return {
            themeId,
            freeThemeId: isCreator ? state.freeThemeId : themeId,
            proPreviewSuppressed: isCreator
              ? false
              : state.proPreviewSuppressed,
            canvas: {
              ...state.canvas,
              backgroundColor: getTheme(themeId).surface,
            },
            pendingSettingsUndo: null,
          }
        }),
      setProPreviewSuppressed: (proPreviewSuppressed) =>
        set((state) =>
          state.proPreviewSuppressed === proPreviewSuppressed
            ? state
            : { proPreviewSuppressed },
        ),
      updateCanvas: (patch) =>
        set((state) => {
          const revealsPro =
            patch.gradient !== undefined ||
            patch.gradientAngle !== undefined ||
            patch.gradientStrength !== undefined ||
            patch.backdropFrame === true ||
            patch.framePadding !== undefined ||
            patch.cardSurface !== undefined ||
            (patch.grain !== undefined && patch.grain !== 'none') ||
            (patch.backgroundEffect !== undefined &&
              patch.backgroundEffect.mode !== 'overall' &&
              patch.backgroundEffect.mode !== state.canvas.backgroundEffect?.mode)
          return {
            canvas: { ...state.canvas, ...patch },
            ...(revealsPro ? { proPreviewSuppressed: false } : {}),
            pendingSettingsUndo: null,
          }
        }),
      updateSignature: (patch) =>
        set((state) => {
          const revealsPro =
            patch.custom === true ||
            patch.name !== undefined ||
            patch.handle !== undefined ||
            patch.tagline !== undefined ||
            patch.avatar !== undefined ||
            patch.squareLogo !== undefined
          return {
            signature: { ...state.signature, ...patch },
            ...(revealsPro ? { proPreviewSuppressed: false } : {}),
            pendingSettingsUndo: null,
          }
        }),
      setSignatureMode: (mode, defaultName) =>
        set((state) => {
          if (mode === 'brand') {
            return {
              signature: { ...state.signature, custom: false },
              export: { ...state.export, removeWatermark: false },
              freeRemoveWatermark: false,
              pendingSettingsUndo: null,
            }
          }
          if (mode === 'none') {
            return {
              signature: { ...state.signature, custom: false },
              export: { ...state.export, removeWatermark: true },
              freeRemoveWatermark: true,
              pendingSettingsUndo: null,
            }
          }
          return {
            signature: {
              ...state.signature,
              custom: true,
              name: state.signature.name ?? defaultName ?? '',
            },
            export: { ...state.export, removeWatermark: false },
            proPreviewSuppressed: false,
            pendingSettingsUndo: null,
          }
        }),
      updateExport: (patch) =>
        set((state) => {
          const revealsPro =
            patch.pdfCover === true ||
            (patch.pdfHeaderStyle !== undefined &&
              patch.pdfHeaderStyle !== 'line')
          return {
            export: { ...state.export, ...patch },
            ...(patch.removeWatermark !== undefined && !state.signature.custom
              ? { freeRemoveWatermark: patch.removeWatermark }
              : {}),
            ...(revealsPro ? { proPreviewSuppressed: false } : {}),
            pendingSettingsUndo: null,
          }
        }),
      setRemoveWatermark: (enabled) =>
        set((state) => ({
          signature: enabled
            ? { ...state.signature, custom: false }
            : state.signature,
          export: {
            ...state.export,
            removeWatermark: enabled,
          },
          freeRemoveWatermark: enabled,
          pendingSettingsUndo: null,
        })),
      setCustomCss: (customCss) =>
        set({ customCss, pendingSettingsUndo: null }),
      toggleEditor: () =>
        set((state) => ({ editorCollapsed: !state.editorCollapsed })),
      toggleInspector: () =>
        set((state) => ({ inspectorCollapsed: !state.inspectorCollapsed })),
      setMobilePane: (mobilePane) => set({ mobilePane }),
      setInspectorTab: (inspectorTab) => set({ inspectorTab }),
    }),
    {
      name: 'md2img-state-v1',
      version: 9,
      migrate: (persisted, version) => {
        const saved = persisted as PersistedAppState & { locale?: Locale }
        let migrated: PersistedAppState = {
          ...saved,
          localePreference: saved.localePreference ?? null,
        }
        if (
          version < 2 &&
          saved.canvas?.backgroundColor === '#f2eee6'
        ) {
          migrated = {
            ...saved,
            canvas: {
              ...saved.canvas,
              backgroundColor: getTheme(saved.themeId ?? 'paper').surface,
            },
          }
        }
        if (version < 3) {
          const drafts = createToolDrafts()
          drafts.markdown = saved.markdown ?? sampleMarkdown
          migrated = {
            ...migrated,
            inputKind: 'markdown',
            drafts,
            codeLanguage: 'typescript',
          }
        }
        if (version < 4) {
          migrated = {
            ...migrated,
            signature: defaultSignature,
            export: {
              ...migrated.export,
              filename:
                migrated.export?.filename === 'md2img'
                  ? 'markgleam'
                  : migrated.export?.filename ?? defaultExport.filename,
            },
          }
        }
        if (version < 5) {
          migrated = {
            ...migrated,
            localePreference: null,
          }
          delete (migrated as PersistedAppState & { locale?: Locale }).locale
        }
        if (version < 6) {
          migrated = {
            ...migrated,
            export: {
              ...defaultExport,
              ...migrated.export,
              splitMode: 'compact',
            },
          }
        }
        if (version < 7) {
          migrated = {
            ...migrated,
            export: {
              ...defaultExport,
              ...migrated.export,
              removeWatermark: false,
            },
          }
        }
        if (version < 8) {
          delete (migrated as PersistedAppState & { membership?: unknown })
            .membership
          migrated = {
            ...migrated,
            export: { ...migrated.export, removeWatermark: false },
          }
        }
        if (version < 9) {
          const themeId = migrated.themeId ?? 'paper'
          migrated = {
            ...migrated,
            freeThemeId: isCreatorTheme(themeId) ? 'paper' : themeId,
            freeRemoveWatermark: Boolean(migrated.export?.removeWatermark),
            proPreviewSuppressed: false,
          }
        }
        return migrated
      },
      partialize: (state) => {
        const snapshot = state.routeDefaultsSnapshot
        return {
          markdown: state.markdown,
          inputKind: state.inputKind,
          drafts: state.drafts,
          codeLanguage: snapshot?.codeLanguageOverridden
            ? snapshot.codeLanguage
            : state.codeLanguage,
          localePreference: state.localePreference,
          appearance: state.appearance,
          themeId: state.themeId,
          freeThemeId: state.freeThemeId,
          freeRemoveWatermark: state.freeRemoveWatermark,
          proPreviewSuppressed: state.proPreviewSuppressed,
          canvas: snapshot
            ? restoreOverriddenKeys(
                state.canvas,
                snapshot.canvas,
                snapshot.canvasKeys,
              )
            : state.canvas,
          signature: state.signature,
          export: snapshot
            ? restoreOverriddenKeys(
                state.export,
                snapshot.export,
                snapshot.exportKeys,
              )
            : state.export,
          customCss: state.customCss,
          editorCollapsed: state.editorCollapsed,
          inspectorCollapsed: state.inspectorCollapsed,
        }
      },
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<PersistedAppState>
        let appearance: string | null = null
        let localePreference = saved.localePreference ?? null
        try {
          appearance = localStorage.getItem('markgleam-appearance')
          const chosen = localStorage.getItem('markgleam-locale')
          if (chosen === 'en' || chosen === 'ja' || chosen === 'zh-CN') localePreference = chosen
        } catch {
          // 浏览器禁止访问本地存储时沿用已加载的偏好。
        }
        return {
          ...current,
          ...saved,
          appearance: appearance === 'dark' || appearance === 'light'
            ? appearance : saved.appearance ?? current.appearance,
          localePreference,
          locale: localePreference ?? current.locale,
          drafts: { ...current.drafts, ...saved.drafts },
          canvas: { ...current.canvas, ...saved.canvas },
          signature: { ...current.signature, ...saved.signature },
          export: { ...current.export, ...saved.export },
        }
      },
    },
  ),
)

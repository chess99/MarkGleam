import { Eye, FileText, FileUp, Image as ImageIcon, Settings2, UserRound } from 'lucide-react'
import { pricingUrlWithReturn } from '../config/pricing'
import type { ResolvedToolPage } from '../data/toolPages'
import { t } from '../i18n'
import { localize } from '../lib/copy'
import { EditorBrand } from './BrandMark'
import { GitHubReadmeImporter } from './GitHubReadmeImporter'
import { ToolContext } from './ToolContext'

// 构建时只输出公开的导航和工作区轮廓，不把示例当作用户的草稿展示。
export function WorkspaceShell({ resolved }: { resolved: ResolvedToolPage }) {
  const { page, locale, canonicalPath } = resolved
  const l = localize(locale)
  const input =
    page.inputKind === 'formula'
      ? l('公式', 'Formula', '数式')
      : page.inputKind === 'code'
        ? l('代码', 'Code', 'コード')
        : page.inputKind === 'batch'
          ? l('文件', 'Files', 'ファイル')
          : page.inputKind === 'mermaid'
            ? 'Mermaid'
            : 'Markdown'
  const activeTab = page.id === 'visual-workspace' ? 'theme' : page.defaults.inspectorTab
  const tabs = ['theme', 'canvas', 'export'] as const
  return (
    <div className="app-shell workspace-shell">
      <header className="topbar">
        <EditorBrand locale={locale} />
        <div className="topbar-actions">
          <a className="pricing-link" href={pricingUrlWithReturn(locale, canonicalPath)}>
            PRO
          </a>
          <button className="account-trigger" disabled aria-hidden="true">
            <UserRound size={17} />
            <span>…</span>
          </button>
          <button className="primary-button top-export" disabled aria-hidden="true">
            <ImageIcon size={17} />
            {t(locale, 'export')}
          </button>
        </div>
      </header>
      <ToolContext resolved={resolved}>
        {page.inputKind === 'github-readme' && (
          <GitHubReadmeImporter
            locale={locale}
            initialUrl={page.sample[locale]}
            disabled
            onImported={() => {}}
          />
        )}
      </ToolContext>
      <main className="workspace mobile-preview" aria-busy="true">
        <section className="pane editor-pane">
          <header className="pane-header">
            <div className="pane-title">
              <span className="pane-icon pane-icon-coral">
                <FileUp size={17} />
              </span>
              {input}
            </div>
          </header>
          <div className="shell-lines" />
        </section>
        <section className="pane preview-pane">
          <header className="pane-header">
            <div className="pane-title">
              <span className="pane-icon pane-icon-green">
                <Eye size={17} />
              </span>
              {t(locale, 'preview')}
            </div>
          </header>
          <div className="preview-container">
            <div className="shell-paper">
              <div className="shell-lines" />
              <span className="sr-only" role="status">
                {l('正在打开编辑器…', 'Opening editor…', 'エディターを開いています…')}
              </span>
            </div>
          </div>
        </section>
        <aside className="pane inspector-pane">
          <div className="inspector-tabs" inert>
            {tabs.map((tab) => (
              <button key={tab} className={tab === activeTab ? 'active' : ''}>
                {t(locale, tab)}
              </button>
            ))}
          </div>
          <div className="shell-options" />
        </aside>
      </main>
      <footer className="statusbar" />
      <div className="mobile-nav" inert>
        <div className="mobile-pane-switcher">
          <button>
            <FileText size={19} />
            {input}
          </button>
          <button className="active">
            <Eye size={19} />
            {t(locale, 'preview')}
          </button>
          <button>
            <Settings2 size={19} />
            {t(locale, 'settings')}
          </button>
        </div>
        <button className="mobile-export">
          <ImageIcon size={21} />
          {t(locale, 'export')}
        </button>
      </div>
    </div>
  )
}

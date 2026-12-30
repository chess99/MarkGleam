import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '../store'

export function FormulaPreview({ formula }: { formula: string }) {
  const locale = useAppStore((state) => state.locale)
  const [katex, setKatex] = useState<typeof import('katex').default | null>()

  useEffect(() => {
    void import('katex').then(
      (module) => setKatex(module.default),
      () => setKatex(null),
    )
  }, [])

  const html = useMemo(() => {
    if (!katex) return
    try {
      return katex.renderToString(formula, {
        displayMode: true,
        throwOnError: true,
        strict: 'warn',
        trust: false,
        output: 'htmlAndMathml',
      })
    } catch {
      return undefined
    }
  }, [formula, katex])

  if (katex === undefined) {
    return (
      <div className="katex-display" data-render-state="loading">
        <span className="render-loader" />
      </div>
    )
  }

  if (html === undefined) {
    return (
      <div className="mermaid-error" data-render-state="error">
        {locale === 'zh-CN'
          ? '公式无法渲染，请检查 LaTeX 语法。'
          : locale === 'ja'
            ? '数式を描画できません。LaTeX の構文を確認してください。'
            : 'The formula could not be rendered. Check the LaTeX syntax.'}
      </div>
    )
  }

  return (
    <div
      data-render-state="ready"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

import { useEffect, useMemo, useState } from 'react'

export function CodePreview({
  code,
  language,
}: {
  code: string
  language: string
}) {
  const [hljs, setHighlighter] = useState<typeof import('highlight.js/lib/common').default | null>()

  useEffect(() => {
    void import('highlight.js/lib/common').then(
      (module) => setHighlighter(module.default),
      () => setHighlighter(null),
    )
  }, [])

  const current = useMemo(() => {
    if (!hljs) return
    try {
      if (language && hljs.getLanguage(language)) {
        return { highlighted: hljs.highlight(code, { language }).value, language }
      }
      const result = hljs.highlightAuto(code)
      return { highlighted: result.value, language: result.language }
    } catch {
      return undefined
    }
  }, [code, language, hljs])

  if (!current) {
    return (
      <pre data-render-state={hljs === undefined ? 'loading' : 'ready'}>
        <code>{code}</code>
      </pre>
    )
  }

  return (
    <pre data-render-state="ready">
      <code
        className={`hljs${current.language ? ` language-${current.language}` : ''}`}
        dangerouslySetInnerHTML={{ __html: current.highlighted }}
      />
    </pre>
  )
}

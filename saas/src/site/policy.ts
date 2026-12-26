import policies from '../../../src/data/policies.json'

// 账户站文档的目录与搜索使用同一份政策正文，避免出现两套退款和隐私承诺。
export function policyDocument(id: 'terms' | 'privacy') {
  const page = policies.pages.find((item) => item.id === id)!
  const render = (language: 'zh-CN' | 'en') =>
    [
      '# ' + page.title[language],
      ...page.sections[language].map(([heading, text]) => '## ' + heading + '\n\n' + text),
    ].join('\n\n')
  return [render('zh-CN'), render('en')] as const
}

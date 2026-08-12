import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const siteOrigin = 'https://markgleam.com'
const baseManifest = JSON.parse(
  await readFile(join(projectRoot, 'src/data/toolPages.json'), 'utf8'),
)
const japanesePages = JSON.parse(
  await readFile(join(projectRoot, 'src/data/toolPages.ja.json'), 'utf8'),
)
const toolManifest = baseManifest.map((page) => {
  const japanese = japanesePages[page.id]
  if (!japanese) throw new Error(`Missing Japanese content for ${page.id}`)
  return {
    ...page,
    jaPath: page.enPath.replace(/^\/en\//, '/ja/'),
    title: { ...page.title, ja: japanese.title },
    description: { ...page.description, ja: japanese.description },
    h1: { ...page.h1, ja: japanese.h1 },
    intro: { ...page.intro, ja: japanese.intro },
    steps: { ...page.steps, ja: japanese.steps },
    limitations: { ...page.limitations, ja: japanese.limitations },
    sample: { ...page.sample, ja: japanese.sample },
    schemaFeatures: { ...page.schemaFeatures, ja: japanese.schemaFeatures },
  }
})
const pricingPage = {
  id: 'pricing',
  path: '/pricing/',
  enPath: '/en/pricing/',
  jaPath: '/ja/pricing/',
  title: {
    'zh-CN': '价格与会员：免费领取 1 年 PRO · MarkGleam',
    en: 'Pricing & Membership: Claim 1 Year of PRO Free · MarkGleam',
    ja: '料金と会員：PRO を 1 年間無料で受け取る · MarkGleam',
  },
  description: {
    'zh-CN': '登录免费领取 1 年 MarkGleam PRO，无需付款、不绑卡、不自动续费。标准年付 ¥59，永久版 ¥129，解锁无水印导出。',
    en: 'Sign in to claim one year of MarkGleam PRO free, with no card or auto-renewal. Standard annual price ¥59; lifetime ¥129.',
    ja: 'ログインして MarkGleam PRO を 1 年間無料で受け取れます。カード・自動更新なし。通常年額 ¥59、永久版 ¥129。',
  },
  h1: {
    'zh-CN': '免费领取 1 年 PRO',
    en: 'Claim 1 year of PRO free',
    ja: 'PRO を 1 年間無料で受け取る',
  },
  intro: {
    'zh-CN': '早期用户登录即可领取一整年 PRO，解锁无水印导出及当前基础权益；无需付款、不绑卡，一年后不会自动续费。',
    en: 'Early users can sign in and claim a full year of PRO, including clean exports and current core benefits, with no payment, card, or automatic renewal.',
    ja: '早期ユーザーはログインするだけで PRO を 1 年間利用でき、透かしなしの書き出しと現在の基本特典が含まれます。支払い、カード、自動更新はありません。',
  },
  steps: {
    'zh-CN': ['使用 Google 或 GitHub 登录', '免费领取 1 年 PRO', '开启无水印导出并查看明确到期日'],
    en: ['Sign in with Google or GitHub', 'Claim one year of PRO free', 'Enable clean exports and see the exact expiry date'],
    ja: ['Google または GitHub でログイン', 'PRO を 1 年間無料で受け取る', '透かしなし書き出しを有効にし期限を確認'],
  },
  limitations: {
    'zh-CN': '免费权益从领取成功时起计算一年，领取无需银行卡且不会自动续费。永久版即将开放，覆盖本地核心 PRO 功能；文档与导出仍只在浏览器本地处理。',
    en: 'The free year starts when the claim succeeds, requires no card, and never auto-renews. The Lifetime plan is coming soon and covers core local PRO features; documents and exports remain local.',
    ja: '無料期間は受け取り成功時から 1 年で、カード不要・自動更新なしです。ローカルの基本 PRO 機能を対象とする永久版は近日公開予定で、文書と書き出しは端末内で処理します。',
  },
  sample: {
    'zh-CN': 'PRO 年付：标准价 ¥59/年，当前免费领取 1 年\nPRO 永久版：¥129，一次购买，永久使用本地核心功能（即将开放）',
    en: 'PRO Annual: standard ¥59/year, currently claim 1 year free\nPRO Lifetime: ¥129 once for permanent access to core local features (coming soon)',
    ja: 'PRO 年間：通常 ¥59/年、現在 1 年間無料\nPRO 永久版：¥129、ローカルの基本機能を永続利用（近日公開）',
  },
  schemaFeatures: {
    'zh-CN': ['无水印导出', '账号权益跨设备使用', '无需付款且不会自动续费'],
    en: ['Clean exports', 'Account benefits across devices', 'No payment or auto-renewal'],
    ja: ['透かしなし書き出し', '端末をまたぐ会員特典', '支払い・自動更新なし'],
  },
}
const manifest = [...toolManifest, pricingPage]
const template = await readFile(join(distRoot, 'index.html'), 'utf8')

const locales = ['zh-CN', 'en', 'ja']
const localeConfig = {
  'zh-CN': {
    language: 'zh-CN',
    ogLocale: 'zh_CN',
    label: '简体中文',
    stepsTitle: '使用步骤',
    limitsTitle: '使用限制',
    sampleTitle: '输入示例',
    tagline: '本地处理 · 免费使用',
    toolsLabel: '工具页面',
    noScript: 'MarkGleam 需要启用 JavaScript；文档、图片与导出处理均在你的浏览器本地完成。',
    interfaceSuffix: '工具界面',
  },
  en: {
    language: 'en',
    ogLocale: 'en_US',
    label: 'English',
    stepsTitle: 'How to use it',
    limitsTitle: 'Limitations',
    sampleTitle: 'Input example',
    tagline: 'Local processing · Free to use',
    toolsLabel: 'Tools',
    noScript: 'MarkGleam requires JavaScript. Documents, images and exports are processed locally in your browser.',
    interfaceSuffix: 'interface',
  },
  ja: {
    language: 'ja',
    ogLocale: 'ja_JP',
    label: '日本語',
    stepsTitle: '使い方',
    limitsTitle: '制限事項',
    sampleTitle: '入力例',
    tagline: 'ローカル処理 · 無料で利用',
    toolsLabel: 'ツール',
    noScript: 'MarkGleam を利用するには JavaScript が必要です。文書、画像、書き出し処理はブラウザ内で完結します。',
    interfaceSuffix: 'ツール画面',
  },
}

const localizedPath = (page, locale) =>
  locale === 'zh-CN' ? page.path : locale === 'en' ? page.enPath : page.jaPath

const escapeHtml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const localized = (page, locale) => ({
  title: page.title[locale],
  description: page.description[locale],
  h1: page.h1[locale],
  intro: page.intro[locale],
  steps: page.steps[locale],
  limitations: page.limitations[locale],
  sample: page.sample[locale],
  schemaFeatures: page.schemaFeatures[locale],
})

const absoluteUrl = (path) => new URL(path, siteOrigin).href

const outputFile = (path) =>
  path === '/' ? join(distRoot, 'index.html') : join(distRoot, path, 'index.html')

const replaceRequired = (html, pattern, replacement, label) => {
  if (!pattern.test(html)) throw new Error(`Unable to replace ${label}`)
  return html.replace(pattern, replacement)
}

const renderStructuredData = (page, locale, canonical, content) => {
  const language = localeConfig[locale].language
  const app = {
    '@type': 'WebApplication',
    '@id': `${canonical}#app`,
    name: content.h1,
    url: canonical,
    description: content.description,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Requires JavaScript and a modern web browser',
    inLanguage: language,
    isAccessibleForFree: true,
    isPartOf: { '@id': `${siteOrigin}/#website` },
    offers: page.id === 'pricing'
      ? [
          { '@type': 'Offer', name: 'PRO Annual', price: '59', priceCurrency: 'CNY' },
          { '@type': 'Offer', name: 'PRO Lifetime', price: '129', priceCurrency: 'CNY' },
        ]
      : { '@type': 'Offer', price: '0', priceCurrency: 'CNY' },
    featureList: content.schemaFeatures,
  }
  const graph = [
    {
      '@type': 'WebSite',
      '@id': `${siteOrigin}/#website`,
      name: 'MarkGleam',
      url: `${siteOrigin}/`,
    },
    app,
  ]

  if (page.path !== '/') {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'MarkGleam',
          item: absoluteUrl(localizedPath(manifest[0], locale)),
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: content.h1,
          item: canonical,
        },
      ],
    })
  }

  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })
    .replaceAll('<', '\\u003c')
}

const renderStaticBody = (page, locale, content) => {
  const pages = manifest
    .map((item) => {
      const path = localizedPath(item, locale)
      return `<a href="${escapeHtml(path)}">${escapeHtml(item.h1[locale])}</a>`
    })
    .join(' · ')
  const config = localeConfig[locale]
  const languageLinks = locales
    .filter((candidate) => candidate !== locale)
    .map(
      (candidate) =>
        `<a href="${escapeHtml(localizedPath(page, candidate))}" lang="${localeConfig[candidate].language}">${localeConfig[candidate].label}</a>`,
    )
    .join(' · ')

  return {
    root: `<div id="root">
      <div class="app-bootstrap">
        <header class="app-bootstrap__bar">
          <p class="app-bootstrap__brand">MarkGleam <span>${escapeHtml(config.tagline)}</span></p>
        </header>
        <main class="app-bootstrap__main">
          <article class="app-bootstrap__copy">
            <h1>${escapeHtml(content.h1)}</h1>
            <p>${escapeHtml(content.intro)}</p>
            <section aria-labelledby="static-steps">
              <h2 id="static-steps">${escapeHtml(config.stepsTitle)}</h2>
              <ol>${content.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
            </section>
            <section aria-labelledby="static-limitations">
              <h2 id="static-limitations">${escapeHtml(config.limitsTitle)}</h2>
              <p>${escapeHtml(content.limitations)}</p>
            </section>
            <section aria-labelledby="static-sample">
              <h2 id="static-sample">${escapeHtml(config.sampleTitle)}</h2>
              <pre><code>${escapeHtml(content.sample)}</code></pre>
            </section>
            <nav aria-label="${config.toolsLabel}">${pages}</nav>
            <p>${languageLinks}</p>
          </article>
        </main>
      </div>
    </div>`,
    noScript: `<noscript>${escapeHtml(config.noScript)}</noscript>`,
  }
}

const renderPage = (page, locale) => {
  const content = localized(page, locale)
  const path = localizedPath(page, locale)
  const canonical = absoluteUrl(path)
  const zhUrl = absoluteUrl(page.path)
  const enUrl = absoluteUrl(page.enPath)
  const jaUrl = absoluteUrl(page.jaPath)
  const language = localeConfig[locale].language
  const ogLocale = localeConfig[locale].ogLocale
  const alternateOgLocales = locales
    .filter((candidate) => candidate !== locale)
    .map(
      (candidate) =>
        `    <meta property="og:locale:alternate" content="${localeConfig[candidate].ogLocale}" />`,
    )
    .join('\n')
  const structuredData = renderStructuredData(page, locale, canonical, content)
  const body = renderStaticBody(page, locale, content)

  let html = template
  html = replaceRequired(html, /<html lang="[^"]+">/, `<html lang="${language}">`, 'html lang')
  html = replaceRequired(html, /<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(content.title)}</title>`, 'title')
  html = replaceRequired(
    html,
    /<meta\s+name="description"\s+content="[\s\S]*?"\s*\/>/,
    `<meta name="description" content="${escapeHtml(content.description)}" />`,
    'description',
  )
  html = replaceRequired(
    html,
    /<link rel="canonical" href="[^"]+"\s*\/>/,
    `<link rel="canonical" href="${canonical}" />
    <link rel="alternate" hreflang="zh-CN" href="${zhUrl}" />
    <link rel="alternate" hreflang="en" href="${enUrl}" />
    <link rel="alternate" hreflang="ja" href="${jaUrl}" />
    <link rel="alternate" hreflang="x-default" href="${zhUrl}" />`,
    'canonical',
  )
  html = replaceRequired(html, /<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${escapeHtml(content.title)}" />`, 'og:title')
  html = replaceRequired(
    html,
    /<meta\s+property="og:description"\s+content="[\s\S]*?"\s*\/>/,
    `<meta property="og:description" content="${escapeHtml(content.description)}" />`,
    'og:description',
  )
  html = replaceRequired(html, /<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonical}" />`, 'og:url')
  html = replaceRequired(
    html,
    /<meta property="og:image:alt" content="[^"]*"\s*\/>/,
    `<meta property="og:image:alt" content="${escapeHtml(
      `${content.h1} ${localeConfig[locale].interfaceSuffix}`,
    )}" />`,
    'og:image:alt',
  )
  html = replaceRequired(
    html,
    /<meta property="og:locale" content="[^"]*"\s*\/>/,
    `<meta property="og:locale" content="${ogLocale}" />
${alternateOgLocales}`,
    'og:locale',
  )
  html = replaceRequired(html, /<meta name="twitter:title" content="[^"]*"\s*\/>/, `<meta name="twitter:title" content="${escapeHtml(content.title)}" />`, 'twitter:title')
  html = replaceRequired(
    html,
    /<meta\s+name="twitter:description"\s+content="[\s\S]*?"\s*\/>/,
    `<meta name="twitter:description" content="${escapeHtml(content.description)}" />`,
    'twitter:description',
  )
  html = replaceRequired(
    html,
    /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
    `<script type="application/ld+json">${structuredData}</script>`,
    'structured data',
  )

  const rootStart = html.indexOf('<div id="root">')
  const noScriptStart = html.indexOf('<noscript>', rootStart)
  const noScriptEnd = html.indexOf('</noscript>', noScriptStart)
  if (rootStart < 0 || noScriptStart < 0 || noScriptEnd < 0) {
    throw new Error('Unable to locate static root content')
  }
  html = `${html.slice(0, rootStart)}${body.root}\n    ${body.noScript}${html.slice(noScriptEnd + '</noscript>'.length)}`

  return html
}

const sitemapEntries = []

for (const page of manifest) {
  for (const locale of locales) {
    const path = localizedPath(page, locale)
    const file = outputFile(path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, renderPage(page, locale), 'utf8')
    sitemapEntries.push(`  <url>
    <loc>${absoluteUrl(path)}</loc>
    <xhtml:link rel="alternate" hreflang="zh-CN" href="${absoluteUrl(page.path)}" />
    <xhtml:link rel="alternate" hreflang="en" href="${absoluteUrl(page.enPath)}" />
    <xhtml:link rel="alternate" hreflang="ja" href="${absoluteUrl(page.jaPath)}" />
    <xhtml:link rel="alternate" hreflang="x-default" href="${absoluteUrl(page.path)}" />
    <lastmod>2026-08-12</lastmod>
  </url>`)
  }
}

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapEntries.join('\n')}
</urlset>
`

await writeFile(join(projectRoot, 'public/sitemap.xml'), sitemap, 'utf8')
await writeFile(join(distRoot, 'sitemap.xml'), sitemap, 'utf8')

console.log(`Generated ${sitemapEntries.length} static SEO pages and sitemap entries.`)

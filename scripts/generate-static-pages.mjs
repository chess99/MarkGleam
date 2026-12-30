import { createElement } from 'react'
import { renderToStaticMarkup, renderToString } from 'react-dom/server'
import { resolveToolPage, toolPages } from '../src/data/toolPages.ts'
import { PricingPage } from '../src/components/PricingPage.tsx'
import { PolicyPage } from '../src/components/PolicyPage.tsx'
import { WorkspaceShell } from '../src/components/WorkspaceShell.tsx'
import { pricingPage, priceFor } from './pricing.mjs'
import policy from '../src/data/policies.json' with { type: 'json' }
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const distRoot = join(projectRoot, 'dist')
const siteOrigin = 'https://markgleam.com'
const manifest = [...toolPages, pricingPage]
const assets = JSON.parse(await readFile(join(distRoot, '.vite/manifest.json'), 'utf8'))
const template = await readFile(join(distRoot, 'index.html'), 'utf8')

const locales = ['zh-CN', 'en', 'ja']
const localeConfig = {
  'zh-CN': {
    language: 'zh-CN',
    ogLocale: 'zh_CN',
    label: '简体中文',
    retry: '加载失败，重新打开',
    stepsTitle: '使用步骤',
    limitsTitle: '使用限制',
    sampleTitle: '输入示例',
    toolsLabel: '工具页面',
    noScript: 'MarkGleam 需要启用 JavaScript；文档、图片与导出处理均在你的浏览器本地完成。',
    interfaceSuffix: '工具界面',
  },
  en: {
    language: 'en',
    ogLocale: 'en_US',
    label: 'English',
    retry: 'Could not load. Try again',
    stepsTitle: 'How to use it',
    limitsTitle: 'Limitations',
    sampleTitle: 'Input example',
    toolsLabel: 'Tools',
    noScript: 'MarkGleam requires JavaScript. Documents, images and exports are processed locally in your browser.',
    interfaceSuffix: 'interface',
  },
  ja: {
    language: 'ja',
    ogLocale: 'ja_JP',
    label: '日本語',
    retry: '読み込み失敗。もう一度開く',
    stepsTitle: '使い方',
    limitsTitle: '制限事項',
    sampleTitle: '入力例',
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
  sample: page.sample?.[locale],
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
      ? [{ '@type': 'Offer', name: 'PRO Lifetime', price: String(priceFor().amount / 100), priceCurrency: priceFor().currency }]
      : { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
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

// 与首屏 HTML 一起请求当前路由的 JS。只跟随静态依赖，按需加载的渲染器仍由文稿决定。
const routePreloads = (entry) => {
  const files = new Set()
  const visit = (key) => {
    if (key === 'index.html') return
    const chunk = assets[key]
    if (!chunk) throw new Error('Missing route chunk: ' + key)
    if (files.has(chunk.file)) return
    files.add(chunk.file)
    for (const dependency of chunk.imports ?? []) visit(dependency)
  }
  visit(entry)
  return [...files].map(file => `<link rel="modulepreload" crossorigin href="/${file}">`).join('\n    ')
}

const renderBody = (page, locale, content, path) => {
  const config = localeConfig[locale]
  const languageLinks = locales
    .filter(candidate => candidate !== locale)
    .map(candidate => `<a href="${escapeHtml(localizedPath(page, candidate))}" lang="${candidate}">${localeConfig[candidate].label}</a>`)
    .join(' ')
  const retry = `<a class="load-retry" href="">${config.retry}</a>`
  if (page.sections || page.id === 'pricing') {
    const component = page.sections
      ? createElement(PolicyPage, { page, locale })
      : createElement(PricingPage, { locale, initialPrice: priceFor().amount })
    return `<div id="root" data-prerendered>${renderToString(component)}</div>
      <noscript><nav class="fallback-languages">${languageLinks}</nav></noscript>${retry}`
  }

  const shell = renderToStaticMarkup(createElement(WorkspaceShell, { resolved: resolveToolPage(path) }))
  const links = [...manifest, ...policy.pages].map(item =>
    `<a href="${escapeHtml(localizedPath(item, locale))}">${escapeHtml((item.h1 ?? item.title)[locale])}</a>`,
  ).join(' ')
  return `<div id="root">${shell}
    <article class="tool-guide">
      <noscript>${escapeHtml(config.noScript)}</noscript>
      <h2>${config.stepsTitle}</h2>
      <ol>${content.steps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
      <h2>${config.limitsTitle}</h2>
      <p>${escapeHtml(content.limitations)}</p>
      <h2>${config.sampleTitle}</h2>
      <pre><code>${escapeHtml(content.sample)}</code></pre>
      <nav aria-label="${config.toolsLabel}">${links}</nav>
      <nav>${languageLinks}</nav>
    </article></div>${retry}`
}

const renderPage = (page, locale) => {
  const content = page.sections ? {
    title: page.title[locale] + ' · MarkGleam',
    h1: page.title[locale],
    description: page.sections[locale][0][1],
  } : localized(page, locale)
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
  const structuredData = page.sections
    ? JSON.stringify({
        '@context': 'https://schema.org', '@type': 'WebPage', name: content.title,
        url: canonical, inLanguage: language,
      })
    : renderStructuredData(page, locale, canonical, content)
  const entry = page.sections ? 'src/components/PolicyPage.tsx'
    : page.id === 'pricing' ? 'src/components/PricingPage.tsx' : 'src/editor.tsx'
  const body = renderBody(page, locale, content, path)

  let html = template.replace('</head>', routePreloads(entry) + '\n  </head>')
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
  html = `${html.slice(0, rootStart)}${body}${html.slice(noScriptEnd + '</noscript>'.length)}`

  return html
}

const sitemapEntries = []

for (const page of [...manifest, ...policy.pages]) {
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
    <xhtml:link rel="alternate" hreflang="x-default" href="${absoluteUrl(page.path)}" />${page.sections ? '' : '\n    <lastmod>2026-08-12</lastmod>'}
  </url>`)
  }
}

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapEntries.join('\n')}
</urlset>
`

await writeFile(join(distRoot, 'sitemap.xml'), sitemap, 'utf8')

console.log(`Generated ${sitemapEntries.length} static SEO pages and sitemap entries.`)

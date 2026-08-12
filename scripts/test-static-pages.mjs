import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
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
  id: 'pricing', path: '/pricing/', enPath: '/en/pricing/', jaPath: '/ja/pricing/',
  title: { 'zh-CN': '价格与会员：免费领取 1 年 PRO · MarkGleam', en: 'Pricing & Membership: Claim 1 Year of PRO Free · MarkGleam', ja: '料金と会員：PRO を 1 年間無料で受け取る · MarkGleam' },
  description: { 'zh-CN': '登录免费领取 1 年 MarkGleam PRO，无需付款、不绑卡、不自动续费。标准年付 ¥59，永久版 ¥129，解锁无水印导出。', en: 'Sign in to claim one year of MarkGleam PRO free, with no card or auto-renewal. Standard annual price ¥59; lifetime ¥129.', ja: 'ログインして MarkGleam PRO を 1 年間無料で受け取れます。カード・自動更新なし。通常年額 ¥59、永久版 ¥129。' },
  h1: { 'zh-CN': '免费领取 1 年 PRO', en: 'Claim 1 year of PRO free', ja: 'PRO を 1 年間無料で受け取る' },
  intro: { 'zh-CN': '早期用户登录即可领取一整年 PRO，解锁无水印导出及当前基础权益；无需付款、不绑卡，一年后不会自动续费。', en: 'Early users can sign in and claim a full year of PRO, including clean exports and current core benefits, with no payment, card, or automatic renewal.', ja: '早期ユーザーはログインするだけで PRO を 1 年間利用でき、透かしなしの書き出しと現在の基本特典が含まれます。支払い、カード、自動更新はありません。' },
  steps: { 'zh-CN': ['使用 Google 或 GitHub 登录', '免费领取 1 年 PRO', '开启无水印导出并查看明确到期日'], en: ['Sign in with Google or GitHub', 'Claim one year of PRO free', 'Enable clean exports and see the exact expiry date'], ja: ['Google または GitHub でログイン', 'PRO を 1 年間無料で受け取る', '透かしなし書き出しを有効にし期限を確認'] },
  limitations: { 'zh-CN': '免费权益从领取成功时起计算一年，领取无需银行卡且不会自动续费。永久版即将开放，覆盖本地核心 PRO 功能；文档与导出仍只在浏览器本地处理。', en: 'The free year starts when the claim succeeds, requires no card, and never auto-renews. The Lifetime plan is coming soon and covers core local PRO features; documents and exports remain local.', ja: '無料期間は受け取り成功時から 1 年で、カード不要・自動更新なしです。ローカルの基本 PRO 機能を対象とする永久版は近日公開予定で、文書と書き出しは端末内で処理します。' },
  sample: { 'zh-CN': 'PRO 年付：标准价 ¥59/年，当前免费领取 1 年\nPRO 永久版：¥129，一次购买，永久使用本地核心功能（即将开放）', en: 'PRO Annual: standard ¥59/year, currently claim 1 year free\nPRO Lifetime: ¥129 once for permanent access to core local features (coming soon)', ja: 'PRO 年間：通常 ¥59/年、現在 1 年間無料\nPRO 永久版：¥129、ローカルの基本機能を永続利用（近日公開）' },
  schemaFeatures: { 'zh-CN': ['无水印导出', '账号权益跨设备使用', '无需付款且不会自动续费'], en: ['Clean exports', 'Account benefits across devices', 'No payment or auto-renewal'], ja: ['透かしなし書き出し', '端末をまたぐ会員特典', '支払い・自動更新なし'] },
}
const manifest = [...toolManifest, pricingPage]
const locales = ['zh-CN', 'en', 'ja']
const localeConfig = {
  'zh-CN': { language: 'zh-CN', interfaceSuffix: '工具界面' },
  en: { language: 'en', interfaceSuffix: 'interface' },
  ja: { language: 'ja', interfaceSuffix: 'ツール画面' },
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

const absoluteUrl = (path) => new URL(path, siteOrigin).href
const outputFile = (path) =>
  path === '/' ? join(distRoot, 'index.html') : join(distRoot, path, 'index.html')
const matchOne = (html, pattern, label, path) => {
  const matches = [...html.matchAll(pattern)]
  assert.equal(matches.length, 1, `${path}: expected one ${label}`)
  return matches[0]
}

assert.equal(manifest.length, 11, 'SEO manifest must contain the workspace, nine tool pages, and pricing')
assert.equal(new Set(manifest.map((page) => page.id)).size, manifest.length, 'Tool page ids must be unique')
assert.equal(new Set(manifest.map((page) => page.path)).size, manifest.length, 'Chinese paths must be unique')
assert.equal(new Set(manifest.map((page) => page.enPath)).size, manifest.length, 'English paths must be unique')
assert.equal(new Set(manifest.map((page) => page.jaPath)).size, manifest.length, 'Japanese paths must be unique')

const allPaths = new Set()
const allTitles = new Set()
const allCanonicals = new Set()

for (const page of manifest) {
  assert.match(page.path, /^\/(?:[a-z0-9-]+\/)?$/, `${page.id}: invalid Chinese path`)
  assert.match(page.enPath, /^\/en\/(?:[a-z0-9-]+\/)?$/, `${page.id}: invalid English path`)
  assert.match(page.jaPath, /^\/ja\/(?:[a-z0-9-]+\/)?$/, `${page.id}: invalid Japanese path`)
  assert.ok(page.intro['zh-CN'].length >= 30, `${page.id}: Chinese intro is too thin`)
  assert.ok(page.intro.en.length >= 60, `${page.id}: English intro is too thin`)
  assert.ok(page.intro.ja.length >= 25, `${page.id}: Japanese intro is too thin`)
  assert.equal(page.steps['zh-CN'].length, 3, `${page.id}: Chinese steps must be concrete`)
  assert.equal(page.steps.en.length, 3, `${page.id}: English steps must be concrete`)
  assert.equal(page.steps.ja.length, 3, `${page.id}: Japanese steps must be concrete`)
  assert.ok(page.limitations['zh-CN'].length >= 25, `${page.id}: Chinese limitation is too thin`)
  assert.ok(page.limitations.en.length >= 50, `${page.id}: English limitation is too thin`)
  assert.ok(page.limitations.ja.length >= 25, `${page.id}: Japanese limitation is too thin`)
  assert.ok(page.schemaFeatures['zh-CN'].length >= 3, `${page.id}: missing Chinese schema features`)
  assert.ok(page.schemaFeatures.en.length >= 3, `${page.id}: missing English schema features`)
  assert.ok(page.schemaFeatures.ja.length >= 3, `${page.id}: missing Japanese schema features`)

  for (const locale of locales) {
    const path = localizedPath(page, locale)
    const alternatePaths = locales
      .filter((candidate) => candidate !== locale)
      .map((candidate) => localizedPath(page, candidate))
    const language = localeConfig[locale].language
    const canonical = absoluteUrl(path)
    const html = await readFile(outputFile(path), 'utf8')
    const expectedTitle = page.title[locale]
    const expectedDescription = page.description[locale]
    const expectedH1 = page.h1[locale]

    assert.ok(!allPaths.has(path), `${path}: duplicate route`)
    assert.ok(!allTitles.has(expectedTitle), `${path}: duplicate title`)
    assert.ok(!allCanonicals.has(canonical), `${path}: duplicate canonical`)
    allPaths.add(path)
    allTitles.add(expectedTitle)
    allCanonicals.add(canonical)

    assert.match(html, new RegExp(`<html lang="${language}">`), `${path}: wrong html lang`)
    assert.ok(html.includes(`<title>${escapeHtml(expectedTitle)}</title>`), `${path}: wrong title`)
    assert.ok(
      html.includes(`<meta name="description" content="${escapeHtml(expectedDescription)}" />`),
      `${path}: wrong description`,
    )
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}" />`), `${path}: wrong canonical`)
    assert.ok(
      html.includes(`<link rel="alternate" hreflang="zh-CN" href="${absoluteUrl(page.path)}" />`),
      `${path}: missing zh-CN alternate`,
    )
    assert.ok(
      html.includes(`<link rel="alternate" hreflang="en" href="${absoluteUrl(page.enPath)}" />`),
      `${path}: missing English alternate`,
    )
    assert.ok(
      html.includes(`<link rel="alternate" hreflang="ja" href="${absoluteUrl(page.jaPath)}" />`),
      `${path}: missing Japanese alternate`,
    )
    assert.ok(
      html.includes(`<link rel="alternate" hreflang="x-default" href="${absoluteUrl(page.path)}" />`),
      `${path}: missing x-default alternate`,
    )
    for (const alternatePath of alternatePaths) {
      assert.ok(
        html.includes(`href="${alternatePath}"`),
        `${path}: missing visible language counterpart ${alternatePath}`,
      )
    }
    assert.ok(!/noindex/i.test(html), `${path}: indexable page unexpectedly contains noindex`)

    const h1 = matchOne(html, /<h1>([\s\S]*?)<\/h1>/g, 'H1', path)
    assert.equal(h1[1], escapeHtml(expectedH1), `${path}: wrong H1`)
    assert.ok(html.includes(escapeHtml(page.intro[locale])), `${path}: intro absent from raw HTML`)
    assert.ok(html.includes(escapeHtml(page.limitations[locale])), `${path}: limitation absent from raw HTML`)
    assert.ok(html.includes(escapeHtml(page.sample[locale])), `${path}: sample absent from raw HTML`)
    assert.ok(html.includes('href="/favicon.svg"'), `${path}: favicon must be root absolute`)
    assert.ok(
      !/\b(?:src|href)="\.\.?\//.test(html),
      `${path}: relative asset reference can break on a deep route`,
    )
    const expectedOgAlt = `${expectedH1} ${localeConfig[locale].interfaceSuffix}`
    assert.ok(
      html.includes(`<meta property="og:image:alt" content="${escapeHtml(expectedOgAlt)}" />`),
      `${path}: wrong og:image:alt`,
    )
    for (const step of page.steps[locale]) {
      assert.ok(html.includes(`<li>${escapeHtml(step)}</li>`), `${path}: missing step ${step}`)
    }

    const schemaMatch = matchOne(
      html,
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
      'JSON-LD block',
      path,
    )
    const schema = JSON.parse(schemaMatch[1])
    const app = schema['@graph'].find((item) => item['@type'] === 'WebApplication')
    assert.ok(app, `${path}: WebApplication schema missing`)
    assert.equal(app.url, canonical, `${path}: schema URL mismatch`)
    assert.equal(app['@id'], `${canonical}#app`, `${path}: schema @id mismatch`)
    assert.equal(app.name, expectedH1, `${path}: schema name mismatch`)
    assert.equal(app.inLanguage, language, `${path}: schema language mismatch`)
    assert.deepEqual(app.featureList, page.schemaFeatures[locale], `${path}: schema features mismatch`)
    if (page.id === 'pricing') {
      assert.deepEqual(app.offers.map((offer) => offer.price), ['59', '129'], `${path}: pricing offers mismatch`)
    }

    const localReferences = [
      ...html.matchAll(/\b(?:src|href)="(\/[^"?#]*)(?:[?#][^"]*)?"/g),
    ].map((match) => match[1])
    assert.ok(localReferences.some((reference) => reference.startsWith('/assets/')), `${path}: assets are not root absolute`)
    for (const reference of localReferences) {
      const referencedFile = reference.endsWith('/')
        ? outputFile(reference)
        : join(distRoot, reference.slice(1))
      await access(referencedFile)
    }
  }
}

const sitemap = await readFile(join(distRoot, 'sitemap.xml'), 'utf8')
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
const expectedUrls = manifest.flatMap((page) =>
  locales.map((locale) => absoluteUrl(localizedPath(page, locale))),
)
assert.deepEqual(new Set(sitemapUrls), new Set(expectedUrls), 'Sitemap URLs must match the manifest exactly')
assert.equal(sitemapUrls.length, expectedUrls.length, 'Sitemap must not contain duplicate URLs')

console.log(`Validated ${allPaths.size} static SEO pages, metadata, schemas, assets and sitemap entries.`)

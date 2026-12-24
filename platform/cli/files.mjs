import { allModules, modules } from './modules.mjs'

export const secretPattern = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|(?:sk_live_|sk-proj-|ghp_)[a-zA-Z0-9_-]{20,}/

// 正向清单。新模块须显式登记，所有源文件和目标路径都经逐级检查。
const files = {
  '': 'components.json .dockerignore .gitattributes .gitignore AGENTS.md Dockerfile LICENSE NOTICE README.md package-lock.json package.json playwright.config.ts tsconfig.json vite.config.ts wrangler.jsonc',
  '.github/workflows': 'verify.yml',
  cli: 'site-ops.mjs mcp-stdio.mjs tenonbox.mjs assemble.mjs files.mjs modules.mjs',
  docs: 'identity.md ui.md settings.md start.md roles.md commerce.md content.md databases.md domestic.md contract.md domain.md platform.md presets.md providers.md cli.md deployment.md testing.md',
  public: 'tenon.svg social.svg',
  scripts: 'check-arch.mjs check-bundle.mjs generate-routes.mjs',
  src: 'product.ts product.json cloudflare.d.ts locale.ts auth-return.ts router.tsx server.tsx ssr.ts',
  'src/styles': 'globals.css',
  'src/documents': 'docs.en.md docs.zh.md privacy.en.md privacy.zh.md terms.en.md terms.zh.md changelog.en.md changelog.zh.md',
  'src/lib': 'utils.ts',
  'src/components/ui': 'button.tsx confirmation.tsx confirm-dialog.tsx preference-radios.tsx switch.tsx sheet.tsx tooltip.tsx toast.tsx dialog.tsx feedback.tsx input.tsx select.tsx table.tsx tabs.tsx',
  'src/components/blocks': 'editorial-fields.tsx listing-cover.tsx admin-controls.tsx app-dialog.tsx navigation.tsx launch-print.tsx document-page.tsx',
  'src/routes': '__root.tsx index.tsx docs.tsx help.tsx changelog.tsx terms.tsx privacy.tsx $.tsx blog.index.tsx blog.$slug.tsx cases.tsx pricing.tsx showcase.tsx api.$.ts ads[.]txt.ts sitemap[.]xml.ts robots[.]txt.ts llms[.]txt.ts',
  'src/contracts': 'mcp-client.mjs site-origin.ts timeline.ts modules.ts ownership.ts site-presentation.ts',
  'src/domain': 'promotions.ts affiliate.ts art.ts catalog.ts trial.ts commerce.ts community.ts posts.ts support.ts credits.ts fixtures.ts fulfillment.ts fulfillment.modules.ts showcase.ts subscription.ts generation.ts core.test.ts billing.test.ts ai.test.ts content.test.ts support.test.ts showcase.test.ts affiliate.test.ts index.ts model.ts operation.ts queries.ts render.ts view.ts',
  'src/platform': 'service-probes.ts server-messages.ts request-locale.ts mcp-guide.mjs mcp-server.mjs business-insights.test.ts chat-stream.ts chat-stream.test.ts acquisition.ts acquisition.test.ts image-normalize.ts media-s3.test.ts media-s3.ts avatar.ts media-files.ts media-files.node.ts post-categories.ts editorial.ts editorial.test.ts ticket-files.ts trial.test.ts backup.ts jobs.ts jobs.test.ts site-health.ts concurrency.test.ts databases.test.ts turso.ts actions.ts admin.ts api.ts auth.ts account-mail.ts account-mail.test.ts features.ts local.ts model.ts dispatch.server.ts runtime.server.ts runtime.node.server.ts runtime.worker.server.ts worker-cron.ts node-start.ts password-codec.ts outbox.ts outbox.test.ts notification-text.ts protocol.ts roles.ts seo.ts site-presentation.ts site-presentation.test.ts settings.ts settings.test.ts storage.ts fixtures.ts core.test.ts billing.test.ts merchant-refunds.test.ts stripe-refunds.test.ts ai.test.ts content.test.ts showcase.test.ts support.test.ts affiliate.test.ts agents.test.ts storage.test.ts cli.test.ts',
  'src/platform/identity': 'prior.ts bridge.ts config.ts config.test.ts control.ts controls.test.ts dialects.test.ts google.test.ts sqlite.ts pg.ts session.ts',
  'src/platform/db': 'business-insights.ts schema.sqlite.ts schema.pg.ts period-report.ts affiliate-lines.ts migrations.ts bootstrap.ts bootstrap.node.ts runtime.ts runtime.node.ts runtime.pg.ts hyperdrive.ts repo.ts select.ts search.ts schema.test.ts',
  'src/providers': 'domestic-client.ts domestic-refunds.ts chat-stream.ts checkout-status.ts merchant-refund.ts creem-amounts.ts creem-subscriptions.ts http.ts index.ts models.ts queue.ts domestic.ts domestic.test.ts qr.ts payments.ts stripe-refunds.ts paypal.ts subscriptions.ts storage.ts types.ts fixtures.ts models.test.ts payments.test.ts',
  'src/ui': 'MarkdownDocument.tsx AvatarEditor.tsx ImageUploader.tsx AuthSocial.tsx Invitations.tsx OperatorPassword.tsx PromoBuyer.tsx Promotions.tsx BusinessInsights.tsx RichAnswer.tsx StreamTurn.tsx CategoryCatalog.tsx EditorialDesk.tsx TicketFiles.tsx Launch.tsx PeriodReport.tsx PartnerOps.tsx PresentationSettings.tsx SiteSettings.tsx Roles.tsx AdminList.tsx Admin.tsx AdminCommerce.tsx AdminPeople.tsx StripeRefund.tsx Rights.tsx Help.tsx Journal.tsx Integrations.tsx VisitorConsent.tsx visitor-services.ts ApiExplorer.tsx site.json Chat.tsx Account.tsx Support.tsx Showcase.tsx Keys.tsx Rewards.tsx art.ts Pricing.tsx Billing.tsx common.tsx Content.tsx Creator.tsx main.tsx routes.ts',
  'skills/tenon-editorial-media': 'SKILL.md',
  'skills/tenon-public-page': 'SKILL.md',
  'skills/tenon-release-check': 'SKILL.md',
  'skills/tenon-project-kickoff': 'SKILL.md',
  'skills/tenon-business-module': 'SKILL.md',
  'skills/tenon-cloudflare-deploy': 'SKILL.md',
  'skills/tenon-quality-audit': 'SKILL.md',
  'skills/tenon-remote-operations': 'SKILL.md',
  '.agents/skills/tenon-business-module': 'SKILL.md',
  '.agents/skills/tenon-cloudflare-deploy': 'SKILL.md',
  '.agents/skills/tenon-editorial-media': 'SKILL.md',
  '.agents/skills/tenon-project-kickoff': 'SKILL.md',
  '.agents/skills/tenon-public-page': 'SKILL.md',
  '.agents/skills/tenon-quality-audit': 'SKILL.md',
  '.agents/skills/tenon-release-check': 'SKILL.md',
  '.agents/skills/tenon-remote-operations': 'SKILL.md',
  '.claude/skills/tenon-business-module': 'SKILL.md',
  '.claude/skills/tenon-cloudflare-deploy': 'SKILL.md',
  '.claude/skills/tenon-editorial-media': 'SKILL.md',
  '.claude/skills/tenon-project-kickoff': 'SKILL.md',
  '.claude/skills/tenon-public-page': 'SKILL.md',
  '.claude/skills/tenon-quality-audit': 'SKILL.md',
  '.claude/skills/tenon-release-check': 'SKILL.md',
  '.claude/skills/tenon-remote-operations': 'SKILL.md',
  '.catpaw/skills/tenon-business-module': 'SKILL.md',
  '.catpaw/skills/tenon-cloudflare-deploy': 'SKILL.md',
  '.catpaw/skills/tenon-editorial-media': 'SKILL.md',
  '.catpaw/skills/tenon-project-kickoff': 'SKILL.md',
  '.catpaw/skills/tenon-public-page': 'SKILL.md',
  '.catpaw/skills/tenon-quality-audit': 'SKILL.md',
  '.catpaw/skills/tenon-release-check': 'SKILL.md',
  '.catpaw/skills/tenon-remote-operations': 'SKILL.md',
  tests: 'template-fixture.mjs visitor-consent.spec.ts google-identity.ts auth-ui.spec.ts worker-hyperdrive.mjs mcp-transports.mjs business-insights.spec.ts chat-runtimes.mjs public-page.spec.ts admin-ui.spec.ts worker-editorial.mjs site-presentation.spec.ts launch.spec.ts showcase.spec.ts acceptance.mjs matrix.mjs acquisition-gate.mjs start-gate.mjs presets.mjs upgrade-history.mjs worker-payments.mjs outbox-runtimes.mjs e2e.ts core.spec.ts billing.spec.ts stripe-refund.spec.ts rights.spec.ts ai.spec.ts content.spec.ts support.spec.ts agents.spec.ts affiliate.spec.ts',
}
const paths = directories => Object.entries(directories).flatMap(([dir, names]) =>
  names.split(' ').map(name => dir ? dir + '/' + name : name))

export const allowed = paths(files)

// 发行源自身的验收脚本，不随用户项目分发。
const repoOnly = new Set([
  'tests/worker-hyperdrive.mjs',
  'tests/chat-runtimes.mjs',
  'src/platform/acquisition.test.ts', 'tests/acquisition-gate.mjs', 'src/platform/jobs.test.ts', 'src/platform/outbox.test.ts', 'src/platform/cli.test.ts', 'tests/presets.mjs', 'tests/start-gate.mjs', 'tests/matrix.mjs', 'tests/acceptance.mjs', 'tests/upgrade-history.mjs', 'tests/worker-payments.mjs', 'tests/outbox-runtimes.mjs', 'tests/worker-editorial.mjs',
])

// 仅迁移旧清单中曾受管的文件，不从项目清单读取任意待删除路径。
export const retiredFiles = [
  ...paths({
    'adapters/shared': 'server.ts verify.mjs',
    'adapters/start': '.gitignore package.json package-lock.json tsconfig.json vite.config.ts serve.mjs verify.mjs playwright.config.ts',
    'adapters/start/src': 'ssr.ts server.tsx router.tsx routes/__root.tsx routes/index.tsx routes/docs.tsx routes/help.tsx routes/changelog.tsx routes/terms.tsx routes/privacy.tsx routes/$.tsx routes/blog.index.tsx routes/blog.$slug.tsx routes/cases.tsx routes/pricing.tsx routes/showcase.tsx routes/api.$.ts routes/sitemap[.]xml.ts',
    'adapters/next': '.gitignore package.json package-lock.json next.config.mjs tsconfig.json server.ts verify.mjs playwright.config.ts',
    'adapters/next/app': 'layout.tsx client.tsx [[...route]]/page.tsx api/[...path]/route.ts sitemap.xml/route.ts robots.txt/route.ts tenon.svg/route.ts social.svg/route.ts',
  }),
  'src/platform/mysql.ts', 'src/platform/oauth.ts', 'src/ui/launch.css', 'src/ui/admin.css', 'src/ui/content.css', 'src/ui/presentation.css', 'src/ui/base.css', 'src/ui/editor.css', 'src/components/blocks/legacy-modal.tsx', 'docs/next.md', 'scripts/dev.ts', 'src/ui/entry.tsx', 'public/robots.txt', 'tsconfig.server.json',
  'src/platform/node.ts', 'src/platform/worker.ts', 'src/platform/http.ts',
  ...repoOnly, 'adapters/start/src/meta.ts', 'src/domain/domain.test.ts', 'src/platform/platform.test.ts',
  'src/providers/providers.test.ts', 'tests/workbench.spec.ts',
]

export function distribution(framework, selected = allModules) {
  if (framework === undefined) return allowed // 发行仓库自检（包括不分发的测试）。
  if (framework !== 'start') throw new Error('新项目仅分发 TanStack Start 根工程')
  const excluded = new Set(allModules.filter(key => !selected.includes(key)).flatMap(key => modules[key].files))
  if (!selected.includes('ai') && !selected.includes('content')) {
    excluded.add('src/domain/art.ts')
    excluded.add('src/ui/art.ts')
  }
  if (!selected.includes('billing')) excluded.add('src/providers/http.ts')
  return allowed.filter(name => !excluded.has(name) && !repoOnly.has(name))
}

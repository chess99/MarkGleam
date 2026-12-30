import { productHelp } from '../site/help'
import { surfaceVisible } from '../contracts/site-presentation'
import { PreferenceRadios } from '../components/ui/preference-radios'
import { useState } from 'react'
import { Link } from './navigation'
import { ArrowRight, Search } from 'lucide-react'
import { canUseAgents, enabled, product } from '../product'
import { Empty, useUi } from './common'
import { ChoiceField } from '../components/blocks/editorial-fields'
import { DocumentPage, documentPanel } from '../components/blocks/document-page'
import { Button, buttonVariants } from '../components/ui/button'
import { Input } from '../components/ui/input'

export function Help() {
  const {
    t, en,
    state: { sandbox, data, site, accountMail, user },
  } = useUi()
  const [query, search] = useState(''),
    [active, select] = useState('')
  const articles = [
    ...productHelp(t),
    {
      enabled: true,
      name: t('账户与安全', 'Account and security'),
      path: '/settings/profile',
      questions: [
        [
          t('如何验证邮箱？', 'How do I verify my email?'),
          sandbox ? t('前往个人资料，点击发送验证链接，再打开页面上显示的本地链接。沙盒不会发送邮件。','In Profile, request a verification link and open the local link on screen. The sandbox does not send email.')
            : accountMail === 'unavailable' ? t('当前暂时无法发送验证邮件。请稍后重试。','Verification email is unavailable. Please try again later.')
            : t(
            '注册后打开验证邮件中的链接，在验证页确认。邮件过期时，前往账户设置重新发送。',
            'Open the link in your verification email and confirm it. If it expires, request a fresh link in Account settings.',
          ),
        ],
        [
          t('忘记密码怎么办？', 'I forgot my password'),
          accountMail === 'unavailable' ? t('当前暂时无法发送重置邮件。请稍后重试。','Reset email is unavailable. Please try again later.')
            : sandbox ? t('在登录页选择找回密码，填写注册邮箱，使用返回的本地链接重设密码。','Choose Forgot password, enter your email and open the local reset link.')
            : t(
            '在登录页选择找回密码，输入注册邮箱，再通过邮件链接设置至少 10 个字符的新密码。请勿把重置链接转发给他人。',
            'Choose Forgot password at login and enter your email. Follow the reset link to set a password of at least 10 characters. Keep the link private.',
          ),
        ],
      ],
    },
    {
      name: t('创作与下载', 'Creating and downloading'),
      path: '/create',
      enabled: enabled('ai'),
      questions: [
        [
          t('如何制作海报？', 'How do I create a poster?'),
          t(
            '在创作描述首行填写标题，下一行描述画面。选好视觉风格与画幅，检查构图后生成。切换风格时，已编辑的描述会保留。',
            'Start with your title and describe the scene below it. Choose a style and ratio, then generate. A custom description survives style changes.',
          ),
        ],
        [
          t('在哪里下载作品？', 'Where are my downloads?'),
          t(
            '进入作品库打开已完成的作品。选择下载保存文件，或选择再次编辑，将参数带回创作台。',
            'Open a completed piece in Library. Download the file or choose Remix to reopen its settings.',
          ),
        ],
        [
          t('生成与预览为什么有差别？', 'Why can results differ from previews?'),
          sandbox
            ? t(
                '本地沙盒使用内置版画、文字、旋律与动画规则演示生成。海报预览和下载使用相同的绘图规则。',
                'This sandbox demonstrates a local image, text, melody and animation engine. Poster previews and downloads use the same rendering rules.',
              )
            : t(
                '预览用于参考构图，在线生成的细节取决于所选模型和输入描述。',
                'The preview is a composition guide. Online results depend on the model and prompt.',
              ),
        ],
        ...(site.chatVisible ? [[
          t('如何继续或删除对话？', 'How do I continue or delete a chat?'),
          t(
            '打开对话页，从最近对话选择记录。当前回复完成后，使用删除按钮并确认。',
            'Choose a recent chat to continue. After the latest response finishes, press Delete and confirm to remove the thread.',
          ),
        ]] : []),
      ],
    },
    {
      name: product.lifetime ? t('永久版与支付','Lifetime access and payments') : t('积分与支付', 'Credits and payments'),
      path: '/settings/billing',
      enabled: enabled('billing'),
      questions: [
        ...(product.lifetime ? [[t('永久版需要续费吗？', 'Do I need to renew?'), t('一次购买，永久使用。你可在会员与账单页面核对购买记录。', 'No renewal is needed. Review your purchase in Membership & billing.')]] : [[
          t('积分有有效期吗？', 'Do credits expire?'),
          (data.signupCredits ?? 0) === 0 ? t('单次购买的积分长期有效。订阅积分按已支付周期计算。', 'One-time packs do not expire. Subscription credits follow the paid period.') : t(
            '注册赠送的积分有效期为 ' +
              data.signupDays +
              ' 天，单次购买的积分长期有效。订阅积分按已支付周期计算。在账户的「积分明细」里查看余额和流水。',
            'Signup credits last ' +
              data.signupDays +
              ' days. One-time packs do not expire. Subscription credits follow the paid period. Open Credits to view your balance and activity.',
          ),
        ]]),
        ...(enabled('ai')
          ? [
              [
                t('任务失败会扣积分吗？', 'What if generation fails?'),
                t(
                  '提交时先预占积分，失败后释放至原批次。若原批次在此期间过期，这些积分将无法继续使用。',
                  'Submitting reserves credits. Failure releases them to their original batch. Credits that have since expired are no longer usable.',
                ),
              ],
            ]
          : []),
        [
          t('如何确认支付状态？', 'How do I check payment status?'),
          t(
            '付款结果以「订单记录」里的状态为准。若已扣款但订单仍显示待付款，请刷新页面核对，避免重复支付。联系支持时附上订单号。',
            'Check the status in Billing. If charged while the order still says pending, refresh the page before paying again. Include the order ID when contacting support.',
          ),
        ],
        ...(product.lifetime ? [] : [[
          t('如何停止自动续费？', 'How do I stop automatic renewal?'),
          t(
            '在账单的订阅区域查看续费方式。自动续费方案提供停止按钮，手动购买的时长到期后需要重新支付。',
            'Check your renewal method under Subscription in Billing. Automatic plans have a stop button. Manual plans require another payment to extend.',
          ),
        ]]),
      ],
    },
    {
      name: t('账户授权与 API', 'API and access'),
      path: '/api-explorer',
      enabled: canUseAgents(user),
      questions: [
        [
          t('如何创建 API 令牌？', 'How do I create an API key?'),
          t(
            '打开访问令牌页面，设置名称和有效期，仅勾选所需操作。创建后立即保存令牌，明文只展示一次。通过 Authorization 请求头使用 Bearer 认证。',
            'Open API keys, name the key, set its lifetime and select only the necessary scopes. Copy the key immediately. It is shown once. Use Bearer authentication in the Authorization header.',
          ),
        ],
        [
          t('如何预览写操作？', 'How do I preview a write?'),
          t(
            '登录后打开 API 控制台，选择操作并填写 JSON 参数。预览请求会带上 X-Preview: true。正式写入时移除预览头，并为每次独立操作指定唯一 Idempotency-Key。重试同一请求时复用原键。',
            'Sign in, choose an operation and edit its JSON in the API console. Preview sends X-Preview: true. Remove that header for writes and set a unique Idempotency-Key per operation. Reuse it for retries.',
          ),
        ],
        [
          t('MCP 请求为什么返回审批编号？', 'Why did MCP return an approval ID?'),
          t(
            '敏感操作需要管理员审批。提交后到管理后台查看待审项目，审批通过才执行。令牌撤销后，尚未执行的授权也会失效。',
            'Sensitive operations require admin approval. Review the request in Admin. Execution follows approval. Revoking a key invalidates pending permissions.',
          ),
        ],
      ],
    },
    {
      name: t('博客与文章', 'Blog and articles'),
      path: '/blog',
      enabled: enabled('content'),
      questions: [
        ...(user?.role === 'admin' ? [[
          t('如何使用 Markdown？', 'How do I use Markdown?'),
          t(
            '在文章编辑器中用井号标记标题、双星号加粗，或使用反引号标记代码。可插入上传的图片并预览。',
            'Use # for headings, ** for bold text, and backticks for code. Insert uploaded images and preview the result before publishing.',
          ),
        ]] : []),
        [
          t('如何查找文章？', 'How do I find posts?'),
          t(
            '在博客输入关键词搜索标题和正文，再用分类缩小范围。没有结果时可清除筛选。',
            'Search the blog by title or body, then narrow results by category. Clear the filters to start over.',
          ),
        ],
      ],
    },
    {
      name: t('项目展示', 'Projects'),
      path: '/showcase',
      enabled: enabled('showcase'),
      questions: [
        [
          t('如何提交项目？', 'How do I submit a project?'),
          t(
            '在发现页填写名称、HTTPS 网址和简介。完成支付后等待审核，通过后项目对外公开。',
            'On Explore, add a name, HTTPS URL and description. Complete payment and await review. Approved projects appear publicly.',
          ),
        ],
      ],
    },
    {
      name: t('兑换码', 'Redeem a code'),
      path: '/settings/redeem',
      enabled: enabled('redeem'),
      questions: [[t('如何使用兑换码？', 'Where do I enter a code?'),
        t('登录要使用权益的账户，在「兑换码」中粘贴完整代码。兑换后可在「会员与账单」查看结果。',
          'Sign in to the account that should receive the benefit. Paste the full code in Redeem, then check Billing.')]],
    },
    {
      name: t('邀请与提现', 'Referrals'),
      path: '/settings/affiliates',
      enabled: enabled('affiliate'),
      questions: [
        [
          t('在哪里查看佣金？', 'Where are referral earnings?'),
          t(
            '在邀请奖励中复制邀请链接、查看可提现金额并申请提现。退款可能冲减可用佣金。',
            'Open Referrals to copy your invite link, check available earnings and request a payout. Refunds may reduce the available amount.',
          ),
        ],
      ],
    },
    {
      name: t('联系支持', 'Support'),
      path: '/settings/tickets',
      enabled: enabled('support'),
      questions: [
        [
          t('如何追踪问题？', 'How do I follow up?'),
          t(
            '提交工单后，在我的工单展开同一主题即可追问。附上时间、订单号或错误提示，不要提供密码和令牌。',
            'Open a ticket and expand it again to follow up. Include relevant timestamps, order IDs and errors. Keep passwords and tokens private.',
          ),
        ],
      ],
    },
  ].filter((item) => item.enabled !== false && surfaceVisible(item.path,site))
  const searchText = query.trim().toLowerCase()
  const current = articles.find(item=>item.path===active)?.path ?? articles[0].path
  const results = articles
    .map((item) => ({
      ...item,
      questions: item.questions.filter((pair) =>
        searchText ? [item.name, ...pair].join(' ').toLowerCase().includes(searchText) : item.path === current,
      ),
    }))
    .filter((item) => item.questions.length)
  return (
    <DocumentPage
      title={t('帮助中心', 'Help center')}
      action={
        enabled('support') && (
          <Link to="/settings/tickets" className={buttonVariants({variant:'outline'})}>
            {t('联系支持', 'Contact support')}
          </Link>
        )
      }
    >
      <label className="relative flex items-center">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-[17px] text-muted-foreground"/>
        <Input aria-label={t('搜索帮助', 'Search help')} className="pl-10"
          type="search"
          placeholder={t('搜索问题、操作或关键词', 'Search questions or keywords')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="grid min-w-0 gap-5 min-[721px]:grid-cols-[215px_minmax(0,1fr)] min-[721px]:gap-8">
        <div className="min-[721px]:hidden">
          <ChoiceField label={t('帮助主题','Help topics')} hideLabel
            choices={articles.map(item=>({value:item.path,label:item.name}))}
            value={searchText ? '' : current} placeholder={t('选择主题','Select a topic')}
            change={path => {search(''); select(path)}} />
        </div>
        <nav aria-label={t('帮助主题', 'Help topics')} className="hidden min-[721px]:flex flex-col items-start gap-1 p-1">
          {articles.map((item) => (
            <Button variant="ghost" className="shrink-0 justify-start aria-pressed:bg-card aria-pressed:text-accent-foreground aria-pressed:shadow-paper"
              key={item.path}
              aria-pressed={!searchText && item.path === current}
              onClick={() => {
                search('')
                select(item.path)
              }}
            >
              {item.name}
            </Button>
          ))}
        </nav>
        <div className="grid min-w-0 gap-5">
          {results.map((item) => (
            <section className={documentPanel} key={item.path}>
              <h2 className="text-xl font-bold tracking-tight">{item.name}</h2>
              {item.questions.map(([q, a]) => (
                <article key={q}>
                  <h3 className="mb-2 text-base font-semibold">{q}</h3>
                  <p className="max-w-[80ch] leading-[1.85] text-muted-foreground">{a}</p>
                </article>
              ))}
              {product.externalApp && item.path === '/' ? (
                <a href={product.externalApp.home[en ? 1 : 0]} className="inline-flex w-fit items-center gap-2 text-accent-foreground hover:underline">
                  {t('打开编辑器','Open editor')}<ArrowRight aria-hidden className="size-4" />
                </a>
              ) : <Link to={item.path} className="inline-flex w-fit items-center gap-2 text-accent-foreground hover:underline [&_svg]:size-4">
                {item.path === '/api-explorer'
                  ? t('打开 API 控制台', 'Open API console')
                  : t('前往', 'Open ') + item.name}
                <ArrowRight />
              </Link>}
            </section>
          ))}
          {!results.length && (
            <Empty>
              <Button variant="outline" onClick={() => search('')}>
                {t('未找到匹配的问题，清除搜索', 'No results. Clear search')}
              </Button>
            </Empty>
          )}
        </div>
      </div>
    </DocumentPage>
  )
}

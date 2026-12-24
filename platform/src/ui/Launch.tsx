import { surfaceVisible } from '../contracts/site-presentation'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { enabled, landingCopy, product } from '../product'
import { paymentOptions, useUi } from './common'
import { Button, buttonVariants } from '../components/ui/button'
import { LaunchPrint } from '../components/blocks/launch-print'
const kicker = 'font-mono text-xs font-semibold tracking-widest text-accent-foreground'
const section = 'mt-10 border-t border-border pt-6'
const heading = 'my-2 text-xl font-bold tracking-tight'
const body = 'max-w-[75ch] leading-relaxed text-muted-foreground'

// 两种首页都只指向真实安装的功能。即使后续移除模块，也保留可达的账户入口。
export function Launch() {
  const { t, login, state: { user, site, data, providers, sandbox, registration } } = useUi()
  const directory = product.preset === 'directory' && enabled('showcase') && site.showcaseVisible
  const billing = enabled('billing')
  const copy = landingCopy()
  const destination = directory ? '/showcase' : billing ? '/pricing' : '/settings'
  const primary = directory ? t('提交我的项目', 'Submit my project') : user ? t('进入我的账户', 'Open my account') : registration === 'invite' ? t('使用邀请注册', 'Register with an invitation') : t('创建免费账户', 'Create a free account')
  const journey = directory ? [
    t('准备项目', 'Prepare a listing'), t('写下项目能做什么，附上访问网址，并挑选封面。', 'Describe what your project does, add its website and choose a cover.'),
    t('付款送审', 'Submit for review'), t('提交前可查看费用。付款后由编辑审核，需要修改时会收到具体意见。', 'Check the listing fee before paying. An editor reviews your submission and sends feedback if needed.'),
    t('公开收录', 'Go public'), t('通过后，读者可以从目录访问你的项目。需要更新时，可先下架再送审。', 'Once approved, readers can visit your project from the directory. Take it down and resubmit to make changes.'),
  ] : [
    t('建立账户', 'Create an account'), t('使用邮箱注册，以后在同一处管理账户和通知。', 'Register with an email address to keep your settings and notifications together.'),
    billing ? t('比较方案', 'Compare plans') : t('完善资料', 'Set up your profile'), billing ? t('对照价格、积分和有效期，再决定是否购买。', 'Compare prices, credits and terms before choosing whether to buy.') : t('查看账户设置，按需更新资料。', 'Review your account settings and update your details.'),
    billing ? t('核对账单', 'Review your billing') : t('查看通知', 'Check your inbox'), billing ? t('在账单页查找订单和积分记录。', 'Find orders and credit history in your billing area.') : t('随时回到账户查看最新通知。', 'Revisit your inbox for account updates.'),
  ]
  const blocks = product.blocks ?? ['story', 'workflow', 'faq']
  const features = [
    {title:t('个人账户','Your account'), text:t('管理资料、登录方式与通知。','Manage your profile, sign-in methods and notifications.'), href:'/settings'},
    ...(enabled('ai') ? [{title:t('创作台','Creative studio'),text:t('从提示词出发，生成作品，再到作品库找回。','Create from a prompt, then find your results in the library.'),href:'/create'}] : []),
    ...(enabled('content') ? [{title:t('编辑部','Journal'),text:t('阅读已发布的文章，按主题继续探索。','Read published articles and explore related topics.'),href:'/blog'}] : []),
    ...(enabled('showcase') ? [{title:t('项目目录','Project directory'),text:t('浏览通过审核的项目，直接访问作者的网站。','Browse reviewed projects and visit their creators’ sites.'),href:'/showcase'}] : []),
  ]
  const quote=product.launchTestimonial
  const plans=(data.plans??[]).filter(p=>p.enabled!==false)
    .map(plan=>({plan,price:paymentOptions(providers,sandbox,plan).price})).filter(item=>item.price).slice(0,3)
  return <main className="mx-auto max-w-[1120px] px-[22px] pt-[clamp(20px,5vw,72px)] pb-[70px]">
    <section data-block="hero" className="grid items-center gap-[clamp(24px,6vw,80px)] min-[691px]:grid-cols-[1.4fr_1fr]">
      <div>
        <p data-slot="kicker" className={kicker}>{site.brand} / {directory ? t('项目目录', 'PROJECT DIRECTORY') : t('会员服务', 'MEMBER SERVICES')}</p>
        <h1 className="my-[.34em] max-w-[15ch] text-[clamp(36px,5.2vw,76px)] leading-[1.08] font-bold tracking-[-.05em] text-balance">{t(...copy.title)}</h1>
        <p className="mt-4 mb-6 max-w-[52ch] text-lg leading-relaxed text-muted-foreground">{t(...copy.summary)}</p>
        <div className="flex flex-wrap items-center gap-2.5">
          {user ? <Link className={buttonVariants({variant:'secondary'})} to={directory ? '/showcase' : '/settings'}>{primary}</Link> :
            <Button variant="secondary" onClick={() => login(destination)}>{primary}</Button>}
          {(directory || billing) && <Link className={buttonVariants({variant:'outline'})} to={destination}>{directory ? t('浏览目录', 'Browse the directory') : t('查看定价', 'See pricing')} <ArrowUpRight /></Link>}
        </div>
      </div>
      <LaunchPrint directory={directory}/>
    </section>
    <section className={section} data-block="features" aria-labelledby="features-title">
      <p className={kicker}>01 / {t('站内导览','EXPLORE')}</p>
      <h2 id="features-title" className={heading}>{t('选一个入口开始。','Choose where to start.')}</h2>
      <div className="mt-5 grid gap-px overflow-hidden rounded-control border border-border bg-border sm:grid-cols-2">
        {features.filter(f=>surfaceVisible(f.href,site)).map(f=><Link key={f.href} to={f.href} className="group grid gap-2 bg-card p-5 focus-visible:outline-offset-[-3px]">
          <strong className="flex items-center justify-between gap-4">{f.title}<ArrowUpRight aria-hidden="true" className="size-4 text-accent-foreground group-hover:-translate-y-0.5"/></strong>
          <span className={body}>{f.text}</span></Link>)}
      </div>
    </section>
    <section data-block="proof" className={section}>
      <p className={kicker}>02 / {t('可核实的信息','ON THE RECORD')}</p>
      <h2 className={heading}>{t('决定之前，看看依据。','Check the record before you decide.')}</h2>
      {typeof quote?.author==='string' && quote.author.trim() && Array.isArray(quote.quote) && quote.quote.length===2 && quote.quote.every(v=>typeof v==='string' && v.trim()) &&
        <figure className="my-5 border-l-2 border-mark pl-5"><blockquote>{t(quote.quote[0],quote.quote[1])}</blockquote><figcaption className="text-sm text-muted-foreground">{quote.author}</figcaption></figure>}
      <p className={body}>{t('从更新记录了解站点的变化，从隐私说明了解哪些信息会被保存。','Read what has changed and see which information the site keeps.')}</p>
      <div className="mt-3 flex gap-5 text-accent-foreground underline"><Link to="/changelog">{t('阅读更新记录','Read the changelog')}</Link><Link to="/privacy">{t('阅读隐私说明','Read the privacy policy')}</Link></div>
    </section>
    {billing && <section className={section} data-block="pricing">
      <p className={kicker}>03 / {t('价格','PRICING')}</p><h2 className={heading}>{t('按需选择方案。','Choose a plan that fits.')}</h2>
      {plans.length ? <div className="mt-4 grid gap-3 sm:grid-cols-3">{plans.map(({plan:p,price})=><article key={p.id} className="rounded-control border border-border bg-card p-4">
        <h3 className="font-semibold">{p.name}</h3>
        <p className="my-2 font-mono text-xl font-bold">{price}</p>
        <p className="text-sm text-muted-foreground">{p.credits} {t('积分','credits')} · {p.interval==='month'?t('每月','Monthly'):p.interval==='year'?t('每年','Yearly'):t('一次性','One-time')}</p>
      </article>)}</div> : <p className={body}>{t('当前没有可购买的方案。','No plans are currently available for purchase.')}</p>}
      {sandbox && <p className="mt-3 text-sm text-muted-foreground">{t('沙盒支付不会实际扣费。','Sandbox payments do not charge a card.')}</p>}
      <Link className="mt-3 inline-block font-semibold text-accent-foreground underline" to="/pricing">{t('对比全部方案','Compare all plans')}</Link>
    </section>}
    {blocks.map(key => key === 'story' ? <section data-block="story" className={section} key={key}>
      <p data-slot="kicker" className={kicker}>{directory ? t('收录原则', 'EDITORIAL POLICY') : t('开始之前', 'BEFORE YOU BEGIN')}</p>
      <h2 className={heading}>{directory ? t('付费送审，通过后收录。', 'A review fee, not a promise of placement.') : t('先逛逛，再决定。', 'Explore before you commit.')}</h2>
      <p className={body}>{directory ? t('编辑会核对简介和链接。退回修改后可沿用原订单再次送审。', 'An editor checks the description and link. If changes are requested, resubmit using the same order.') :
        t('注册不需要银行卡，不会自动创建付费订单。', 'Registration does not require a card or create a paid order.')}</p>
    </section> : key === 'workflow' ? <section data-block="workflow" className={section + ' grid gap-6 min-[691px]:grid-cols-3'} key={key} aria-label={t('使用流程', 'How it works')}>
      {[0, 1, 2].map(i => <article key={i}><small className={kicker}>0{i + 1}</small><h2 className={heading}>{journey[i * 2]}</h2><p className={body}>{journey[i * 2 + 1]}</p></article>)}
    </section> : key === 'faq' ? <section data-block="faq" className={section} key={key}>
      <h2 className={heading}>{t('常见问题', 'Common questions')}</h2>
      <details className="py-3"><summary className="cursor-pointer font-semibold">{directory ? t('项目下架会自动退款吗？', 'Does taking a listing down issue a refund?') : t('我需要马上付费吗？', 'Do I need to pay now?')}</summary>
        <p className={body}>{directory ? t('不会。下架只改变公开状态，退款需另行处理。', 'No. Taking a listing down changes its visibility only. Refunds are handled separately.') :
          t('不用。创建账户不会扣费。', 'No. Creating an account is free.')}</p></details>
      <details className="border-t border-border py-3"><summary className="cursor-pointer font-semibold">{t('注册需要什么？','What do I need to register?')}</summary><p className={body}>{registration==='invite'?t('准备一个有效邮箱和站点邀请码。','Have an email address and a valid site invitation ready.'):t('使用电子邮箱创建账户。','Use an email address to create an account.')}</p></details>
      <details className="border-t border-border py-3"><summary className="cursor-pointer font-semibold">{t('在哪里更改隐私偏好？','Where can I change my privacy preferences?')}</summary><p className={body}>{t('前往页脚的隐私页面，即可查看说明和调整本浏览器的选择。','Open the privacy page in the footer to review the policy and change this browser’s preferences.')}</p></details>
      <Link className="font-semibold text-accent-foreground hover:underline" to="/help">{t('前往帮助中心', 'Visit the help center')} ↗</Link>
    </section> : null)}
    <section className={section+' flex flex-wrap items-center justify-between gap-4'} data-block="cta">
      <div><p className={kicker}>{site.brand}</p><h2 className={heading}>{user?t('继续你的旅程。','Pick up where you left off.'):t('准备好开始了吗？','Ready to get started?')}</h2></div>
      <Link className={buttonVariants({variant:'secondary'})} to={user?destination:'/register'}>{user?t('继续','Continue'):t('前往注册','Go to registration')} ↗</Link>
    </section>
  </main>
}

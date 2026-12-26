import { useConfirmation } from '../../../components/ui/confirmation'
import { useState } from 'react'
import { ArrowUpRight, Plus } from 'lucide-react'
import { paymentOptions } from '../../billing/ui/orders'
import type { Submission, ShowcasePage } from '../domain/model'
import { Busy, Empty, Modal, Pager, Retry, Send, Status, useHistoryPage, useRemote, useUi, values } from '../../../ui/common'

import { DocumentPage, paperStyle } from '../../../components/blocks/document-page'
import { SearchField, ChoiceField, fieldLabel } from '../../../components/blocks/editorial-fields'
import { ListingCover } from './ListingCover'
import { Button } from '../../../components/ui/button'
import { Input, Textarea } from '../../../components/ui/input'

export function Showcase() {
  const ask = useConfirmation()
  const {
    state: { user, data, sandbox, providers },
    initialShowcase,
    t,
    run,
    pay,
    login,
  } = useUi()
  const [open, set] = useState(false)
  const [editing, edit] = useState('')
  const detail = useRemote<Submission>(editing ? 'actions/submission.mine' : '', { id: editing })
  const current = editing ? detail.value : undefined
  const close = () => { set(false); edit('') }
  const [query, search] = useState('')
  const [page, turn] = useState(0)
  const size = 12
  const params = new URLSearchParams({ query: query.trim(), limit: String(size), offset: String(page * size) })
  const initial = !user && !query.trim() && !page ? initialShowcase : undefined
  const remote = useRemote<ShowcasePage>(initial ? '' : 'showcase?' + params, undefined, user && data, query.trim() ? 200 : 0)
  const result = initial ? { ...remote, value: initial } : remote
  const submissions = useHistoryPage('submissions', t('我的提交', 'My submissions'))
  const { price } = data.submissionPrice === undefined ? {price:''} : paymentOptions(providers, sandbox, {
    id: 'submission', interval: 'once', price: data.submissionPrice, cnyPrice: providers.cnyPrices?.submission,
  })
  return (
    <DocumentPage
      title={t('发现', 'Explore')}
      action={
        <Button variant="secondary" disabled={!price} onClick={() => (user ? set(true) : login())}>
          <Plus />
          {t('提交项目', 'Submit a project')}
        </Button>
      }
    >
      <p className="leading-relaxed text-muted-foreground">{price ? t('投稿审核费：', 'Listing review fee: ') + price + t('。退回修改和重新送审不重复收费。', '. No new fee for revisions or resubmission.') :
        t('在线投稿支付暂未开放。已收录的项目可正常浏览。', 'Listing payments are currently unavailable. You can still browse published projects.')}</p>
      <SearchField label={t('搜索项目', 'Search projects')} placeholder={t('搜索项目名称或简介', 'Search by project name or description')}
        maxLength={254} value={query} onChange={e => { search(e.target.value); turn(0) }}/>
      {result.error ? <Retry {...result} /> : !result.value ? <Empty><Busy /></Empty> : result.value.items.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {result.value.items.map((s) => (
            <article key={s.id} className={paperStyle + ' grid content-start gap-3'}>
              <ListingCover cover={s.cover}/>
              <a className="group w-fit" target="_blank" rel="noopener noreferrer nofollow" href={s.url}>
                <h2 className="text-xl font-bold tracking-tight group-hover:text-accent-foreground">
                  {s.title} <ArrowUpRight aria-hidden="true" className="inline size-4 text-accent-foreground"/>
                </h2>
              </a>
              <p className="leading-relaxed text-muted-foreground">{s.body}</p>
            </article>
          ))}
        </div>
      ) : query.trim() ? (
        <Empty>
          <Button variant="outline" onClick={() => { search(''); turn(0) }}>
            {t('没有匹配的项目，清除搜索', 'No matches. Clear search')}
          </Button>
        </Empty>
      ) : (
        <Empty>{t('还没有公开项目，欢迎提交第一份作品。', 'Be the first to share a project.')}</Empty>
      )}
      <Pager label={t('公开项目', 'Public projects')} page={page} turn={turn} loading={!result.value}
        more={(page + 1) * size < (result.value?.total ?? 0)} />
      {!!data.submissions?.length && (
        <>
          <h2 className="text-xl font-bold">{t('我的提交', 'My submissions')}</h2>
          {submissions.items.map((s) => (
            <div className={paperStyle + ' grid justify-items-start gap-3'} key={s.id}>
              <h3 className="text-base font-semibold">{s.title}</h3>
              <Status value={s.status} />
              {s.reviewNote && <p className="rounded-control border-s-2 border-mark bg-accent p-3">{t('编辑意见', 'Editor feedback')}: {s.reviewNote}</p>}
              {['correction', 'withdrawn'].includes(s.status) && <Button variant="outline" onClick={() => { edit(s.id); set(true) }}>
                {t('修改并送审', 'Revise and resubmit')}</Button>}
              {s.status === 'approved' && <Button variant="outline" onClick={async () => (await ask(t('下架后读者将看不到此项目。原订单保留。', 'Remove this listing from public view? The order is unchanged.'))) &&
                run('submission.withdraw', { id: s.id, revision: s.reviewVersion })}>{t('下架项目', 'Take down listing')}</Button>}
              {s.status === 'unpaid' && <Button variant="outline" onClick={() => pay(s.orderId)}>{t('继续支付', 'Pay')}</Button>}
            </div>
          ))}
          {submissions.pager}
        </>
      )}
      {open && (
        <Modal title={editing ? t('修改投稿', 'Revise listing') : t('提交项目', 'Submit project')} close={close}>
          {editing && !current ? detail.error ? <Retry {...detail} /> : <Busy /> : <form key={editing || 'new'} className="grid min-w-0 gap-4"
            onSubmit={(e) =>
              run(editing ? 'submission.resubmit' : 'submission.create', { ...values(e),
                ...(current ? { id: current.id, revision: current.reviewVersion } : {
                  expectedPrice: data.submissionPrice, expectedCnyPrice: providers.cnyPrices?.submission ?? 0,
                }) }, (r) => {
                close()
                submissions.first()
                if (r.orderId) pay(r.orderId)
              })
            }
          >
            <label className={fieldLabel}>
              {t('项目名称', 'Project name')}
              <Input name="title" defaultValue={current?.title} required maxLength={150} />
            </label>
            <label className={fieldLabel}>
              {t('网址', 'URL')}
              <Input name="url" defaultValue={current?.url} type="url" required placeholder="https://" />
            </label>
            <label className={fieldLabel}>
              {t('简介', 'Description')}
              <Textarea name="body" defaultValue={current?.body} required maxLength={4000} />
            </label>
            <ChoiceField label={t('项目封面', 'Listing cover')} name="cover" defaultValue={current?.cover || 'none'}
              choices={[{value:'none', label:t('无封面', 'No cover')}, {value:'weave', label:t('经纬', 'Weave')},
                {value:'hills', label:t('远山', 'Hills')}, {value:'orbit', label:t('轨道', 'Orbit')}]}/>
            {current?.reviewNote && <p className="rounded-control border-s-2 border-mark bg-accent p-3">{t('编辑意见', 'Editor feedback')}: {current.reviewNote}</p>}
            <p className="text-sm leading-relaxed text-muted-foreground">
              {editing ? t('沿用原订单，无需再次付款。通过审核后才会公开。', 'Your existing order covers this revision. It stays private until approved.') : t(
                '付款后进入审核，审核通过后公开展示。',
                'Projects are reviewed after payment and listed upon approval.',
              )}
            </p>
            <Send operation={editing ? 'submission.resubmit' : 'submission.create'} disabled={!editing && !price}>
              {editing ? t('重新送审', 'Resubmit for review') : price
                ? t('提交并支付', 'Submit and pay') + ' ' + price
                : t('在线支付暂未开放', 'Payments unavailable')}
            </Send>
          </form>}
        </Modal>
      )}
    </DocumentPage>
  )
}

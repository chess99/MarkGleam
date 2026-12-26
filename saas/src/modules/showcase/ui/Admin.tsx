import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { useConfirmation } from '../../../components/ui/confirmation'
import { Input, Textarea } from '../../../components/ui/input'
import { adminStyle as ui, AdminButton, AdminDialog } from '../../../components/blocks/admin-controls'
import { ListingCover } from './ListingCover'
import { useLocalOrder } from '../../billing/ui/Records'
import { PaymentRefund } from '../../billing/ui/StripeRefund'
import { AdminList } from '../../../ui/AdminList'
import type { Submission as RecordData } from '../domain/model'
import { useUi, values, Send, Status, stamp } from '../../../ui/common'
import type { PanelProps } from '../../../ui/module'

type Submission = RecordData & {email?: string}

function SubmissionOrder({
  orderId,
  userId,
  contentStatus,
  refundMode,
  close,
}: {
  orderId: string
  userId: string
  contentStatus: Submission['status']
  refundMode: boolean
  close: () => void
}) {
  const { t, run, state } = useUi()
  const { result, refresh } = useLocalOrder(orderId, userId)
  const record = typeof result === 'object' && result.order.planId === 'submission' ? result : undefined
  return (
    <AdminDialog
      title={refundMode ? t('拒绝投稿并退款', 'Decline and refund submission') : t('投稿订单', 'Submission order')}
      close={close}
    >
      <p className="leading-relaxed text-muted-foreground">
        {t('内容状态（审核列表）', 'Content status (review list)')}: <Status value={contentStatus} />
      </p>
      <p className="leading-relaxed text-muted-foreground">
        {t(
          '这里只读取本站订单。本站状态不能确认支付渠道是否已完成退款。',
          'This only reads the site’s order record. Local status cannot confirm that the payment provider completed a refund.',
        )}
      </p>
      <div className={ui.row}>
        <span role="status">
          {t('本地订单状态', 'Local order status')}:{' '}
          {record ? (
            <Status value={record.order.status} />
          ) : result === 'error' ? (
            t('读取失败，请重试', 'Could not read the order. Try again.')
          ) : result ? (
            t('未知（无法查看此订单）', 'Unknown (order unavailable)')
          ) : (
            t('正在读取…', 'Reading…')
          )}
        </span>
        <AdminButton disabled={!result} onClick={refresh}>
          {t('刷新本地记录', 'Refresh local record')}
        </AdminButton>
      </div>
      {record && (
        <small className={ui.note}>
          {t('本地记录读取时间', 'Local record checked')}: {stamp(record.at)}
        </small>
      )}
      {refundMode && state.admin && record && (
        <section className={ui.stack}>
          <p>
            {t(
              '只有确认全额退款后才拒绝投稿并撤销相关权益。等待渠道结果时不重复提交。',
              'The submission is declined only after a confirmed full refund. Do not resubmit while the provider outcome is unknown.',
            )}
          </p>
          {state.sandbox && record.order.status === 'paid' ? (
            <AdminButton variant="destructive" onClick={() => run('billing.refund', { orderId }, refresh)}>
              {t('确认沙盒退款', 'Confirm sandbox refund')}
            </AdminButton>
          ) : !state.sandbox &&
            record.order.paymentProvider &&
            ['stripe', 'creem', 'paypal', 'alipay', 'wechat'].includes(record.order.paymentProvider) &&
            ['paid', 'refunded'].includes(record.order.status) ? (
            <PaymentRefund
              order={record.order}
              refresh={() => {
                refresh()
              }}
            />
          ) : null}
        </section>
      )}
    </AdminDialog>
  )
}

function SubmissionReviewRow({ submission: s }: { submission: Submission }) {
  const ask = useConfirmation()
  const {
    t,
    run,
    busy,
    state: { admin, permissions = [] },
  } = useUi('submission.review', 'submission.unpublish')
  const [decision, decide] = useState<'correct' | 'hide'>()
  const [note, writeNote] = useState('')
  const revision = s.reviewVersion
  const [open, setOpen] = useState(false)
  const [refundMode, setRefundMode] = useState(false)
  const canReadOrder = Boolean(s.orderId && s.userId && (admin || permissions.includes('billing.orders')))
  return (
    <div className={ui.row}>
      <div>
        <a className="text-accent-foreground hover:underline" href={s.url} target="_blank" rel="noreferrer">
          {s.title} <ArrowUpRight />
        </a>{' '}
        <span>
          {t('内容状态', 'Content status')}: <Status value={s.status} />
        </span>
        <p className="leading-relaxed text-muted-foreground">{s.body}</p>
        <small className={ui.note}>{s.email ?? s.userId}</small>
        <div>
          {canReadOrder ? (
            <AdminButton
              variant="ghost"
              className="h-auto min-h-0 px-1 py-0 text-accent-foreground"
              onClick={() => {
                setRefundMode(false)
                setOpen(true)
              }}
            >
              {t('查看本地订单状态', 'Check local order status')}
            </AdminButton>
          ) : (
            <small className={ui.note}>{t('本地订单状态：未知', 'Local order status: Unknown')}</small>
          )}
        </div>
        {s.reviewNote && (
          <p className="leading-relaxed text-muted-foreground">
            {t('编辑意见', 'Editor feedback')}: {s.reviewNote}
          </p>
        )}
        {s.cover && s.cover !== 'none' && <ListingCover cover={s.cover} label={t('投稿封面', 'Listing cover')} />}
      </div>
      <div className={ui.group}>
        {s.status === 'pending' && (
          <>
            <AdminButton
              variant="secondary"
              disabled={busy}
              onClick={async () =>
                (await ask(t('通过后会公开项目。继续吗？', 'Publish this listing?'))) &&
                run('submission.review', { id: s.id, approve: true, revision })
              }
            >
              {t('通过', 'Approve')}
            </AdminButton>
            <AdminButton
              onClick={() => {
                writeNote('')
                decide('correct')
              }}
            >
              {t('退回修改', 'Request changes')}
            </AdminButton>
          </>
        )}
        {admin && canReadOrder && ['pending', 'correction', 'approved'].includes(s.status) && (
          <AdminButton
            variant="destructive"
            onClick={() => {
              setRefundMode(true)
              setOpen(true)
            }}
          >
            {t('拒绝并退款', 'Decline and refund')}
          </AdminButton>
        )}
        {s.status === 'approved' && (
          <AdminButton
            onClick={() => {
              writeNote('')
              decide('hide')
            }}
          >
            {t('下架', 'Unpublish')}
          </AdminButton>
        )}
      </div>
      {decision && (
        <AdminDialog
          title={decision === 'hide' ? t('下架投稿', 'Unpublish listing') : t('退回修改', 'Request changes')}
          close={() => decide(undefined)}
        >
          <form
            className={ui.stack}
            onSubmit={(e) => {
              e.preventDefault()
              run(
                decision === 'hide' ? 'submission.unpublish' : 'submission.review',
                {
                  id: s.id,
                  revision,
                  reason: note,
                  ...(decision === 'correct' && { approve: false }),
                },
                () => decide(undefined),
              )
            }}
          >
            <label className={ui.label}>
              {t('给作者的说明', 'Feedback for the author')}
              <Textarea value={note} onChange={(e) => writeNote(e.target.value)} required maxLength={500} />
            </label>
            <p className="leading-relaxed text-muted-foreground">
              {t(
                '此操作不会退款。作者可按意见修改，沿用原订单再次送审。',
                'This does not issue a refund. The author can revise and resubmit using the same order.',
              )}
            </p>
            <AdminButton type="submit" variant="secondary" disabled={busy || !note.trim()}>
              {t('确认并通知作者', 'Confirm and notify author')}
            </AdminButton>
          </form>
        </AdminDialog>
      )}
      {open && canReadOrder && (
        <SubmissionOrder
          key={s.orderId + ':' + s.userId}
          orderId={s.orderId}
          userId={s.userId}
          contentStatus={s.status}
          refundMode={refundMode}
          close={() => setOpen(false)}
        />
      )}
    </div>
  )
}

export default function Submissions({ initial }: PanelProps) {
  const { t, run, busy, state: { admin, data } } = useUi('submission.settings')
  return <>
    {admin && data.submissionPrice !== undefined && (
      <form className={ui.group} key={data.submissionPrice} onSubmit={event => {
        const { price } = values(event)
        void run('submission.settings', { submissionPrice: Math.round(Number(price) * 100) })
      }}>
        <label className="grid gap-1.5 text-sm font-semibold">
          {t('新投稿审核费（美元）', 'Review fee for new listings (USD)')}
          <Input type="number" name="price" disabled={busy} required min="0.01" max="1000000" step=".01"
            defaultValue={data.submissionPrice / 100} />
        </label>
        <Send operation="submission.settings" variant="dark">{t('保存投稿费', 'Save fee')}</Send>
      </form>
    )}
    <AdminList<Submission>
      operation="submission.list"
      initial={initial}
      placeholder={t('搜索投稿名称、网址或邮箱', 'Search projects, URLs or emails')}
      labels={['unpaid', 'pending', 'correction', 'approved', 'withdrawn', 'rejected']}
      render={(page) => (
        <div className={ui.list}>
          {page.map((s) => (
            <SubmissionReviewRow key={s.id} submission={s} />
          ))}
        </div>
      )}
    />
  </>
}

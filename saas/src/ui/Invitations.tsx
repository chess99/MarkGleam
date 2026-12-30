import { useState } from 'react'
import { adminStyle as ui, AdminButton } from '../components/blocks/admin-controls'
import { Input } from '../components/ui/input'
import { Alert } from '../components/ui/feedback'
import { Busy, Copy, Empty, Retry, Send, stamp, useRemote, useUi, values } from './common'
import { Table } from './AdminList'

type Invitation = {
  id:string; createdAt:number; expiresAt:number; usedAt?:number; revokedAt?:number; disabledAt?:number
  usedCount:number; maxUses:number
}
type Issued = {id:string; invite:string; expiresAt:number}
export function Invitations() {
  const { state, t, run, busy, notify } = useUi('auth/admin/invitations', 'auth/admin/invitations/')
  const auth = state.admin?.auth
  const list = useRemote<{ items: Invitation[]; total: number }>(
    auth?.invitations ? 'admin/invitations' : '',
    undefined,
    state,
  )
  const [issued, setIssued] = useState<Issued[]>([])
  const [revoke, setRevoke] = useState('')
  if (!auth?.invitations) return null
  return (
    <div className={ui.stack}>
      <section className={ui.section}>
        <h2 className="text-lg font-bold">{t('签发邀请码', 'Issue registration invitations')}</h2>
        <p>
          {state.registration === 'invite'
            ? t('新用户首次注册需要邀请码。','New accounts require an invitation.')
            : t('目前开放注册。切换到邀请制后才会核验邀请码。','Registration is open. Codes are checked only when invite-only registration is enabled.')}
          {t('请私下分享，邀请码仅在签发时显示。',' Share codes privately. You can view them only when issued.')}
        </p>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            const { days, count, maxUses } = values(event)
            void run('auth/admin/invitations', { days:Number(days), count:Number(count), maxUses:Number(maxUses) }, (result) => {
              const items=result.items ?? []
              if (items.length) setIssued(items)
              else if (result.id && result.invite && result.expiresAt)
                setIssued([{id:result.id, invite:result.invite, expiresAt:result.expiresAt}])
            })
          }}
        >
          <label className={ui.label}>
            {t('有效期（天）', 'Valid for (days)')}
            <Input name="days" type="number" min={1} max={30} step={1} defaultValue={7} required />
          </label>
          <label className={ui.label}>
            {t('邀请码数量','Number of codes')}
            <Input name="count" type="number" min={1} max={25} step={1} defaultValue={1} required />
          </label>
          <label className={ui.label}>
            {t('每个码的名额','Uses per code')}
            <Input name="maxUses" type="number" min={1} max={100} step={1} defaultValue={1} required />
          </label>
          <Send operation="auth/admin/invitations" disabled={issued.length>0}>{t('签发邀请码', 'Issue invitation')}</Send>
        </form>
        {issued.length>0 && (
          <Alert>
            <div className="grid gap-2">
              <strong>
                {t(
                  '请保存邀请码；关闭本页后不能再查看。',
                  'Save these codes. You can’t view them again after leaving.',
                )}
              </strong>
              <ul className="grid gap-1">
                {issued.map(row=><li key={row.id}><code className="select-all break-all">{row.invite}</code></li>)}
              </ul>
              <small>{t('到期', 'Expires')} {stamp(issued[0].expiresAt)}</small>
              <div className={ui.group}>
                <Copy value={issued.map(row=>row.invite).join('\n')} />
                <AdminButton onClick={() => setIssued([])}>{t('隐藏邀请码', 'Hide codes')}</AdminButton>
              </div>
            </div>
          </Alert>
        )}
      </section>
      <section className={ui.section}>
        <div className={ui.row}>
          <h2 className="text-lg font-bold">{t('最近签发', 'Recently issued')}</h2>
          <AdminButton onClick={list.reload}>{t('刷新', 'Refresh')}</AdminButton>
        </div>
        {list.error ? (
          <Retry {...list} />
        ) : !list.value ? (
          <Busy />
        ) : list.value.items.length === 0 ? (
          <Empty />
        ) : (
          <>
            {list.value.total > list.value.items.length && (
              <p className={ui.note}>
                {t(
                  `共 ${list.value.total} 条，仅显示最近 ${list.value.items.length} 条。`,
                  `Showing the latest ${list.value.items.length} of ${list.value.total} records.`,
                )}
              </p>
            )}
            <Table
              columns={[
                t('记录编号', 'Record ID'),
                t('签发时间', 'Issued'),
                t('到期时间', 'Expires'),
                t('名额用量', 'Uses'),
                t('状态', 'Status'),
                t('操作', 'Action'),
              ]}
              rows={list.value.items.map((row) => {
                const exhausted = row.usedCount >= row.maxUses
                const expired = row.expiresAt <= Date.now()
                const available = !row.revokedAt && !exhausted && !expired
                return [
                  <code>{row.id}</code>,
                  stamp(row.createdAt),
                  stamp(row.expiresAt),
                  row.usedCount + ' / ' + row.maxUses,
                  row.revokedAt
                    ? t('已撤销', 'Revoked')
                    : expired ? t('已到期', 'Expired')
                    : exhausted ? t('已用完', 'Exhausted')
                    : row.disabledAt ? t('已暂停', 'Paused')
                    : t('可使用', 'Available'),
                  !available ? (
                    '—'
                  ) : revoke === row.id ? (
                    <div className={ui.group}>
                      <AdminButton
                        disabled={busy}
                        onClick={() =>
                          void run('auth/admin/invitations/revoke', { id: row.id }, () => {
                            setRevoke('')
                            // A revoked code should not stay visible or be copied as if still usable.
                            setIssued(current => current.filter(item=>item.id!==row.id))
                            notify(t('邀请码已撤销', 'Invitation revoked'))
                          })
                        }
                      >
                        {t('确认撤销', 'Confirm revoke')}
                      </AdminButton>
                      <AdminButton disabled={busy} onClick={() => setRevoke('')}>
                        {t('取消', 'Cancel')}
                      </AdminButton>
                    </div>
                  ) : (
                    <div className={ui.group}>
                      <AdminButton disabled={busy} onClick={() => run('auth/admin/invitations/state',
                        { id:row.id, enabled:!!row.disabledAt }, () => {
                          setIssued(current=>current.filter(item=>item.id!==row.id))
                          notify(row.disabledAt ? t('邀请码已启用','Invitation resumed') : t('邀请码已暂停','Invitation paused'))
                        })}>
                        {row.disabledAt ? t('恢复启用','Resume invitation') : t('暂停使用','Pause invitation')}
                      </AdminButton>
                      <AdminButton disabled={busy} onClick={() => setRevoke(row.id)}>
                        {t('撤销邀请码', 'Revoke invitation')}
                      </AdminButton>
                    </div>
                  ),
                ]
              })}
            />
          </>
        )}
      </section>
    </div>
  )
}

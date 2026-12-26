import { useConfirmation } from '../../../components/ui/confirmation'
import { adminStyle as ui, AdminButton } from '../../../components/blocks/admin-controls'
import { AdminList } from '../../../ui/AdminList'
import type { Agent, Approval } from './types'
import { useUi, Status, stamp } from '../../../ui/common'
import type { PanelProps } from '../../../ui/module'

export default function Agents({ section, initial }: PanelProps) {
  const { t, run } = useUi()
  const ask = useConfirmation()
  function decisions(name: string, id: string) {
    return (
      <div className={ui.group}>
        <AdminButton
          variant="secondary"
          onClick={async () =>
            (await ask(t('确认通过并执行？', 'Approve and execute?'))) && run(name, { id, approve: true })
          }
        >
          {t('通过', 'Approve')}
        </AdminButton>
        <AdminButton
          onClick={async () => (await ask(t('确认拒绝？', 'Reject request?'))) && run(name, { id, approve: false })}
        >
          {t('拒绝', 'Reject')}
        </AdminButton>
      </div>
    )
  }
  switch (section) {
    case 'approvals':
      return (
        <AdminList<Approval>
          operation="approval.list"
          initial={initial}
          labels={['pending', 'approved', 'rejected']}
          placeholder={t('搜索操作、令牌或申请编号', 'Search operation, key or ID')}
          render={(page) => (
            <div className={ui.list}>
              {page.map((a) => (
                <div className={ui.row} key={a.id}>
                  <div>
                    <b>{a.operation}</b> <Status value={a.status} />
                    <small className={ui.note}>
                      {a.agentName ?? a.agentId} · {stamp(a.createdAt)}
                    </small>
                    <code>{JSON.stringify(a.input)}</code>
                    {a.quote && (
                      <p className="leading-relaxed text-muted-foreground">
                        {t('报价', 'Quote')} · {JSON.stringify(a.quote)}
                      </p>
                    )}
                  </div>
                  {a.status === 'pending' && decisions('approval.decide', a.id)}
                </div>
              ))}
            </div>
          )}
        />
      )
    case 'agents':
      return (
        <AdminList<Agent>
          operation="agent.list"
          labels={['active', 'expired', 'revoked']}
          placeholder={t('搜索令牌名称、编号或邮箱', 'Search keys, IDs or email')}
          render={(page) => (
            <div className={ui.list}>
              {page.map((a) => (
                <div className={ui.row} key={a.id}>
                  <div>
                    <b>{a.name}</b> · {a.email ?? a.userId}
                    <small className={ui.note}>{a.scopes.join(' · ')}</small>
                  </div>
                  {a.revokedAt || a.expiresAt <= Date.now() ? (
                    <small className={ui.note}>{a.revokedAt ? t('已撤销', 'Revoked') : t('已过期', 'Expired')}</small>
                  ) : (
                    <AdminButton
                      onClick={async () =>
                        (await ask(t('确定撤销令牌？', 'Revoke key?'))) && run('agent.revoke', { id: a.id })
                      }
                    >
                      {t('撤销', 'Revoke')}
                    </AdminButton>
                  )}
                </div>
              ))}
            </div>
          )}
        />
      )
    default:
      return null
  }
}

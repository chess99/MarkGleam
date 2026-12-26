import { adminStyle as ui, AdminDialog } from '../../../components/blocks/admin-controls'
import { AdminRecords, RecordIdentity } from '../../../components/blocks/admin-records'
import { stamp, useUi, type Entry } from '../../../ui/common'

type Job = Entry & { kind: string; cost: number; provider?: string; finishedAt?: number }

export default function Tasks({ userId }: { userId?: string }) {
  const { t } = useUi()
  return (
    <AdminRecords<Job>
      operation="ai.tasks"
      userId={userId}
      labels={['pending', 'succeeded', 'failed']}
      placeholder={t('搜索任务编号、类型或模型', 'Search ID, task type or provider')}
      itemLabel={t('生成任务', 'Task')}
      valueLabel={t('积分', 'Credits')}
      summary={(job) => ({ name: job.kind, provider: job.provider, value: job.cost, at: job.finishedAt })}
      renderDetail={(job, close) => (
        <AdminDialog key={job.id} title={t('任务详情', 'Task details')} close={close}>
          <RecordIdentity row={job} />
          <div className={ui.row}>
            {job.kind} · {job.provider || '—'}
            <span>
              {job.cost} {t('积分', 'credits')}
            </span>
          </div>
          {job.finishedAt && (
            <div className={ui.row}>
              {t('完成时间', 'Finished')}
              <span>{stamp(job.finishedAt)}</span>
            </div>
          )}
        </AdminDialog>
      )}
    />
  )
}

export function TaskPanel() {
  return <Tasks />
}

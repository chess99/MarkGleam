import { useState, type ComponentProps, type ReactNode } from 'react'
import { AdminList, Table } from '../../ui/AdminList'
import { Copy, Status, stamp, useUi, type Entry, type User } from '../../ui/common'
import { adminStyle as ui, AdminButton, AdminDialog } from './admin-controls'

type Operation = Extract<ComponentProps<typeof AdminList>, { operation: string }>['operation']
type RecordsProps<T extends Entry> = {
  operation: Operation
  userId?: string
  labels?: string[]
  placeholder: string
  itemLabel: string
  valueLabel: string
  summary: (row: T) => { name: string; provider?: string; value: ReactNode; at?: number }
  renderDetail: (row: T, close: () => void, userId?: string) => ReactNode
}

export function AdminRecords<T extends Entry>(props: RecordsProps<T>) {
  const { t, state: { admin } } = useUi()
  const { operation, userId } = props
  const [selected, select] = useState<User>()
  const [choosing, choose] = useState(false)
  const person = userId ?? selected?.id
  return (
    <>
      {admin && !userId && (
        <div className={ui.group}>
          <AdminButton aria-label={t('筛选用户', 'Filter by user')} onClick={() => choose(true)}>
            {selected ? selected.name + ' · ' + selected.email : t('所有用户', 'All users')}
          </AdminButton>
          {selected && <AdminButton onClick={() => select(undefined)}>{t('清除筛选', 'Clear filter')}</AdminButton>}
          {choosing && (
            <AdminDialog title={t('筛选用户', 'Filter by user')} close={() => choose(false)} className="h-[min(90dvh,40rem)] content-start">
              <AdminList<User>
                operation="admin.accounts"
                pageSize={6}
                placeholder={t('查找昵称、邮箱或编号', 'Search name, email or ID')}
                render={(items) => (
                  <div className={ui.list}>
                    {items.map((u) => (
                      <div key={u.id} className={ui.row}>
                        <div>
                          <b>{u.name}</b>
                          <small className={ui.note}>{u.email}</small>
                        </div>
                        <AdminButton
                          aria-label={t('选择', 'Select') + ' ' + u.name}
                          onClick={() => {
                            select(u)
                            choose(false)
                          }}
                        >
                          {t('选择', 'Select')}
                        </AdminButton>
                      </div>
                    ))}
                  </div>
                )}
              />
            </AdminDialog>
          )}
        </div>
      )}
      <RecordList key={operation + ':' + (person ?? '')} {...props} userId={person} />
    </>
  )
}

function RecordList<T extends Entry>({
  operation, userId, labels, placeholder, itemLabel, valueLabel, summary, renderDetail,
}: RecordsProps<T>) {
  const { t } = useUi()
  const [detail, open] = useState<T>()
  return (
    <>
      <AdminList<T>
        operation={operation}
        userId={userId}
        labels={labels}
        placeholder={placeholder}
        render={(page) => (
          <Table
            columns={[itemLabel, t('用户', 'User'), valueLabel, t('状态', 'Status'), t('时间', 'Time')]}
            rows={page.map((row) => {
              const { name, provider, value, at } = summary(row)
              return [
                <div>
                  <AdminButton
                    variant="ghost"
                    className="h-auto min-h-0 px-1 py-0 text-accent-foreground"
                    onClick={() => open(row)}
                  >
                    {name}
                  </AdminButton>
                  <small className={ui.note}>
                    {row.id.slice(0, 8)} · {provider || '—'}
                  </small>
                </div>,
                <span title={row.userId}>{row.userName || row.userId}</span>,
                value,
                <Status value={row.status} />,
                <small className={ui.note}>{stamp(at ?? row.createdAt)}</small>,
              ]
            })}
          />
        )}
      />
      {detail && renderDetail(detail, () => open((active) => (active === detail ? undefined : active)), userId)}
    </>
  )
}

export function RecordIdentity({ row, statusPrefix }: { row: Entry; statusPrefix?: ReactNode }) {
  const { t } = useUi()
  return (
    <>
      <div className={ui.row}>
        <code>{row.id}</code>
        <Copy value={row.id} />
      </div>
      <div className={ui.row}>
        {row.userName ?? row.userId}
        <span>
          {statusPrefix}
          <Status value={row.status} />
        </span>
      </div>
      <div className={ui.row}>
        {t('创建时间', 'Created')}
        <span>{stamp(row.createdAt)}</span>
      </div>
    </>
  )
}

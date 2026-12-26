import { useState } from 'react'
import { adminStyle as ui, AdminButton } from '../components/blocks/admin-controls'
import { Alert } from '../components/ui/feedback'
import { Input } from '../components/ui/input'
import { Send, useUi, values } from './common'

export function OperatorPassword({ userId, name, close }: { userId: string; name: string; close: () => void }) {
  const { t, run, busy, notify } = useUi('auth/admin/password')
  const [error, setError] = useState('')
  return (
    <form
      className={ui.section}
      method="post"
      onSubmit={(event) => {
        const form = event.currentTarget
        const { password, newPassword, confirmPassword } = values(event)
        if (newPassword !== confirmPassword) {
          setError(t('两次输入的新密码不一致。', 'The new passwords do not match.'))
          return
        }
        setError('')
        form.reset()
        void run('auth/admin/password', { userId, password, newPassword }, () => {
          close()
          notify(
            t(
              '密码已更新，目标账户的会话和令牌已撤销。',
              'Password changed. The account’s sessions and keys were revoked.',
            ),
          )
        })
      }}
    >
      <h3 className="text-base font-bold">{t('为 ' + name + ' 重置密码', 'Reset password for ' + name)}</h3>
      <p>
        {t(
          '仅适用于已设密码的普通账户。保存后，此账户的登录会话、API 令牌及未处理的审批会失效。',
          'For ordinary accounts with an existing password. Saving revokes that account’s sessions, API keys and outstanding approvals.',
        )}
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      <label className={ui.label}>
        {t('你的管理员密码', 'Your administrator password')}
        <Input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={128}
          disabled={busy}
        />
      </label>
      <label className={ui.label}>
        {t('为该账户设置的新密码', 'New password for this account')}
        <Input
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={128}
          disabled={busy}
        />
      </label>
      <label className={ui.label}>
        {t('确认该账户的新密码', 'Confirm new password')}
        <Input
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={128}
          disabled={busy}
        />
      </label>
      <div className={ui.group}>
        <Send operation="auth/admin/password">{t('重新验证并改密', 'Verify and reset password')}</Send>
        <AdminButton onClick={close} disabled={busy}>
          {t('取消', 'Cancel')}
        </AdminButton>
      </div>
    </form>
  )
}

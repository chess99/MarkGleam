import { useLocation } from '@tanstack/react-router'
import { useRef, useState, type FormEvent } from 'react'
import { Cloud, HardDrive, Mail } from 'lucide-react'
import { AdminButton, AdminDialog, adminStyle as ui } from '../../../components/blocks/admin-controls'
import { Alert, Badge } from '../../../components/ui/feedback'
import { Input } from '../../../components/ui/input'
import { Busy, Retry, request, useRemote, useUi, values } from '../../../ui/common'
import { Manual, PickResource } from './Resources'
import { api, type Profile, type Service, type Action } from './profile'

const label = ui.label + ' [&_input]:font-normal'

function ConnectionCard({ profile, returned, reload }: { profile: Profile; returned?: string; reload: () => void }) {
  const { t, refresh } = useUi()
  const { connection, service, pending, locked } = profile
  const email = service === 'email',
    name = email ? 'Cloudflare Email' : 'Cloudflare R2'
  const [action, edit] = useState<Action | undefined>(pending && returned === 'select' ? 'finish' : undefined)
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [message, report] = useState('')
  const running = useRef(false)
  const feedback: Record<string, string> = {
    expired: t('授权会话已失效，请重新连接。', 'The authorization session expired. Please reconnect.'),
    denied: t('你已取消授权，原配置保持不变。', 'Authorization canceled. Your settings are unchanged.'),
    error: t(
      '未能完成授权，请核对回调地址和权限后重试。',
      'Could not complete authorization. Check the callback URL and permissions.',
    ),
    changed: t('配置已变化，请刷新后重试。', 'Settings changed. Refresh before trying again.'),
    review: t(
      '连接已更新，请在 Cloudflare 检查旧授权。',
      'Connection updated. Review the previous authorization in Cloudflare.',
    ),
    connected: connection ? t('授权完成，可测试连接。', 'Connected. You can now test this connection.') : '',
  }
  const titles: Record<Action, string> = {
    start: t('授权连接', 'Authorize'),
    manual: t('手动配置', 'Set up manually'),
    test: email ? t('发送测试邮件', 'Send test email') : t('测试读写', 'Test storage'),
    disconnect: t('断开连接', 'Disconnect'),
    finish: t('选择资源', 'Choose resources'),
    cancel: t('取消授权', 'Cancel authorization'),
  }
  const open = (a?: Action) => {
    edit(a)
    fail('')
  }
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    const input = values(e)
    if (running.current || !action) return
    running.current = true
    wait(true)
    fail('')
    report('')
    const { create, newBucket, siteFiles, ...fields } = input
    try {
      const result = await request(api, {
        service,
        action,
        version: connection?.version,
        ...fields,
        ...(create && { create: true, bucket_name: newBucket }),
        ...(siteFiles && { siteFiles: true }),
      })
      if (action === 'start') {
        window.location.assign(result.url)
        return
      }
      open()
      if (action === 'test') {
        report(
          email
            ? t(
                '发信服务已接受测试邮件，请检查所有者邮箱。',
                'The provider accepted the test email. Check your owner inbox.',
              )
            : t('测试文件已写入、读回并清理。', 'The test file was written, read back and removed.'),
        )
      } else {
        if (action === 'cancel')
          report(
            t(
              '本次授权已取消，现有连接保持不变。',
              'Authorization canceled. Your existing connection is unchanged.',
            ) + (result.revoked ? '' : t(' 请在 Cloudflare 核对授权。', ' Check authorization in Cloudflare.')),
          )
        else if (action === 'disconnect')
          report(
            result.revoked
              ? t('连接已移除，授权已撤销。', 'Connection removed and authorization revoked.')
              : t(
                  '本站已移除连接，请在 Cloudflare 检查并撤销不再使用的凭据。',
                  'Connection removed locally. Revoke unused credentials in Cloudflare.',
                ),
          )
        else
          report(
            result.review ? feedback.review : t('连接已保存，可测试连接。', 'Connection saved. You can now test it.'),
          )
        reload()
        void refresh()
      }
    } catch (err) {
      fail((err as Error).message)
    } finally {
      running.current = false
      wait(false)
    }
  }
  const status = locked
    ? t('部署管理', 'Deployment managed')
    : connection
      ? t('已连接', 'Connected')
      : t('未连接', 'Not connected')
  return (
    <section className={ui.section} aria-label={name}>
      <div className={ui.row}>
        <h3 className="flex items-center gap-2 font-semibold">
          {email ? <Mail className="size-5" /> : <HardDrive className="size-5" />}
          {name}
        </h3>
        <Badge tone={!locked && connection ? 'success' : 'neutral'}>{status}</Badge>
      </div>
      <div className={ui.note + ' break-words'}>
        {connection ? (
          <>
            <p className="font-medium text-foreground">
              {email ? connection.from : connection.bucket + '/' + connection.prefix}
            </p>
            <p>
              {connection.method === 'manual'
                ? t('手动配置', 'Manual')
                : connection.method === 'broker'
                  ? t('授权中转', 'Brokered OAuth')
                  : 'OAuth'}
              {connection.siteFiles && t(' · 包含站点文件', ' · Includes site files')}
              {connection.domain && ' · ' + connection.domain}
            </p>
          </>
        ) : email ? (
          t(
            '发送登录验证码、账户邮件和客服回复通知。',
            'Send sign-in codes, account emails and support notifications.',
          )
        ) : (
          t(
            '保存生成的作品，也可将站点文件放入私有桶。',
            'Store generated media and optionally keep site files in a private bucket.',
          )
        )}
        {locked && (
          <p>
            {t(
              '部署配置优先。要切换服务，请先检查环境变量和绑定。',
              'Deployment settings take precedence. Check environment variables and bindings before switching.',
            )}
          </p>
        )}
        {!locked && !profile.method && (
          <details className="mt-2">
            <summary className="cursor-pointer underline">{t('启用 OAuth 连接', 'Enable OAuth connections')}</summary>
            <p>
              {t(
                '配置 Cloudflare OAuth 客户端后即可授权。请登记此回调地址。',
                'Configure a Cloudflare OAuth client and register this callback URL.',
              )}
            </p>
            <code className="break-all">{profile.callback}</code>
          </details>
        )}
      </div>
      {(message || feedback[returned ?? '']) && (
        <Alert tone={!message && ['error', 'changed', 'expired'].includes(returned ?? '') ? 'danger' : 'neutral'}>
          {message || feedback[returned!]}
        </Alert>
      )}
      <div className={ui.group + ' mt-auto'}>
        {!locked && (
          <>
            {pending ? (
              <>
                <AdminButton variant="default" onClick={() => open('finish')}>
                  {titles.finish}
                </AdminButton>
                <AdminButton onClick={() => open('cancel')}>{titles.cancel}</AdminButton>
              </>
            ) : (
              profile.method && (
                <AdminButton variant="default" onClick={() => open('start')}>
                  <Cloud />
                  {connection ? t('重新授权', 'Reconnect') : titles.start}
                </AdminButton>
              )
            )}
            {!pending && <AdminButton onClick={() => open('manual')}>{titles.manual}</AdminButton>}
            {connection && <AdminButton onClick={() => open('test')}>{titles.test}</AdminButton>}
          </>
        )}
        {connection && (
          <AdminButton variant="ghost" onClick={() => open('disconnect')}>
            {titles.disconnect}
          </AdminButton>
        )}
      </div>
      {action && (
        <AdminDialog
          title={name + ' · ' + titles[action]}
          close={() => {
            if (!busy) open()
          }}
        >
          <form className={ui.stack} method="post" autoComplete="off" onSubmit={submit}>
            {error && <Alert tone="danger">{error}</Alert>}
            {action === 'start' && (
              <p>
                {profile.broker
                  ? t('授权将通过以下服务完成。', 'Authorization will go through this provider.')
                  : t(
                      '前往 Cloudflare 授权，返回后选择要连接的资源。',
                      'Authorize on Cloudflare, then return to choose your resources.',
                    )}{' '}
                {profile.broker}
              </p>
            )}
            {action === 'manual' && <Manual profile={profile} />}
            {action === 'test' && (
              <p>
                {email
                  ? t(
                      '将向已验证的站点所有者邮箱发送一封测试邮件。',
                      'Send one test email to the verified site owner.',
                    )
                  : t(
                      '在当前目录写入一个随机测试文件，核对内容后删除。',
                      'Write a temporary file in the selected directory, verify its contents and delete it.',
                    )}
              </p>
            )}
            {action === 'disconnect' && (
              <p>
                {email
                  ? t(
                      '将移除本站的 Cloudflare 发信配置。请确认已准备其他发信方式，以免影响验证码和密码重置。',
                      'Remove this email configuration. Set up an alternative to keep codes and password resets available.',
                    )
                  : t(
                      '已有文件不会删除，依赖此连接的文件可能无法访问。请先完成迁移。',
                      'Files will remain in the bucket. Migrate them before disconnecting to avoid losing access.',
                    )}
              </p>
            )}
            {action === 'cancel' && (
              <p>
                {t(
                  '取消本次授权，已保存的连接保持不变。',
                  'Cancel this authorization and keep your existing connection.',
                )}
              </p>
            )}
            {connection && (action === 'manual' || action === 'start' || action === 'finish') && (
              <Alert>
                {t(
                  '保存后将替换此连接，请确认旧资源已经迁移。',
                  'Saving replaces this connection. Migrate existing resources first.',
                )}
              </Alert>
            )}
            {action === 'finish' ? (
              <PickResource profile={profile} disabled={busy} />
            ) : (
              <>
                {action !== 'cancel' && (
                  <label className={label}>
                    {t('账户密码', 'Account password')}
                    <Input type="password" name="password" autoComplete="current-password" required />
                  </label>
                )}
                <AdminButton type="submit" disabled={busy} variant={action === 'disconnect' ? 'outline' : 'default'}>
                  {busy ? <Busy /> : action === 'manual' ? t('保存连接', 'Save connection') : titles[action]}
                </AdminButton>
              </>
            )}
          </form>
        </AdminDialog>
      )}
    </section>
  )
}

export default function CloudflareSettings() {
  const data = useRemote<Record<Service, Profile>>(api)
  const params = new URLSearchParams(useLocation({ select: location => location.searchStr }))
  if (data.error) return <Retry {...data} />
  if (!data.value) return <Busy />
  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      {(['email', 'r2'] as const).map((service) => (
        <ConnectionCard
          key={service}
          profile={data.value![service]}
          reload={data.reload}
          returned={params.get('cloudflare') === service ? (params.get('outcome') ?? undefined) : undefined}
        />
      ))}
    </div>
  )
}

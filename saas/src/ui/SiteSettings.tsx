import { Badge } from '../components/ui/feedback'
import { Input } from '../components/ui/input'
import { adminStyle as ui, AdminButton, AdminDialog, AdminSelect } from '../components/blocks/admin-controls'
import { lazy, Suspense, useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import { AdminList, Table } from './AdminList'
import { Send, useUi, values } from './common'

const CloudflareSettings = lazy(() => import('../integrations/cloudflare/ui/CloudflareSettings'))

export function SiteSettings() {
  const {
    state: { admin, emailOtpEnabled, accountMail },
    run,
    t,
    notify,
    busy,
  } = useUi('admin/settings', 'admin/settings/test')
  const fields = admin?.settings?.fields ?? []
  const [editing, edit] = useState(''),
    [remove, clear] = useState(false)
  const [toggle,setToggle]=useState('false')
  const field = fields.find((f) => f.id === editing && f.source !== 'environment')
  function open(id: string, remove = false) {
    setToggle(fields.find(f=>f.id===id)?.enabled?'true':'false')
    edit(id)
    clear(remove)
  }
  function close() {
    if (!busy) edit('')
  }
  const fieldsHaveOAuth=fields.some(f=>/^(GOOGLE|GITHUB)_/.test(f.id))
  const clientId=field?.id.endsWith('_CLIENT_ID')
  const otpSetting=field?.id==='EMAIL_OTP_ENABLED'
  const booleanSetting=field?.id==='GOOGLE_ONE_TAP' || otpSetting
  const sources = {
    environment: t('环境变量', 'Environment'),
    database: t('数据库', 'Database'),
    unset: t('未配置', 'Not configured'),
  }
  return (
    <>
      <p className="leading-relaxed text-muted-foreground">
        {t(
          '环境变量由部署环境管理。修改其他配置需要重新验证账户密码。',
          'Environment variables are managed by your deployment. Changing other settings requires your account password.',
        )}
      </p>
      {admin?.settings?.cloudflare && <Suspense fallback={null}><CloudflareSettings /></Suspense>}
      {fieldsHaveOAuth && <div className={ui.note}>
        <p>{t('Google 和 GitHub 分别需要客户端 ID 与密钥。设置不回显已有值。Google 一键登录默认关闭，只有 Google 配置齐全时才会显示。','Google and GitHub each require a client ID and a secret. Existing values are never shown. One Tap is off by default and appears only when Google is fully configured.')}</p>
        <p>{t('在各渠道登记本站公开身份服务域名下的回调地址：','Register these callback paths on your public identity origin with the respective provider:')} <code>/api/identity/callback/google</code> · <code>/api/identity/callback/github</code></p>
      </div>}
      <AdminList
        rows={fields}
        search={(f) => [f.label, f.service, f.id].join(' ')}
        placeholder={t('搜索服务或配置项', 'Find a service or setting')}
        render={(page) => (
          <Table
            columns={[t('服务', 'Service'), t('配置项', 'Setting'), t('来源', 'Source'), t('操作', 'Actions')]}
            rows={page.map((f) => [
              f.id==='EMAIL_OTP_ENABLED'?t('邮箱验证码登录','Email code sign-in'):f.service,
              <div>
                <b>{typeof f.enabled==='boolean' ? f.enabled ? t('已开启','On') : t('已关闭','Off') : f.label}</b>
                {f.id==='EMAIL_OTP_ENABLED' && f.enabled && !emailOtpEnabled && <p className={ui.note}>
                  {accountMail==='unavailable'?t('请先配置发信服务。','Set up account email first.'):t('请检查认证配置。','Check authentication settings.')}
                </p>}
                <small className={ui.note}>{f.id}</small>
                {f.legacyPayment &&
                  <small className={ui.note}>{t('仅用于历史订单', 'Existing orders only')}</small>}
              </div>,
              <Badge tone={f.configured ? 'success' : 'neutral'}>{sources[f.source]}</Badge>,
              f.source === 'environment' ? (
                <small className={ui.note}>
                  <LockKeyhole /> {t('只读', 'Read only')}
                </small>
              ) : (
                <div className={ui.group}>
                  <AdminButton onClick={() => open(f.id)}>
                    {typeof f.enabled==='boolean' ? t('修改','Edit') : f.configured ? t('替换', 'Replace') : t('设置', 'Set')}
                  </AdminButton>
                  {f.source === 'database' && (
                    <AdminButton onClick={() => open(f.id, true)}>{t('删除', 'Remove')}</AdminButton>
                  )}
                </div>
              ),
            ])}
          />
        )}
      />
      {field && (
        <AdminDialog title={remove ? t('删除配置', 'Remove setting') : t('更新配置', 'Update setting')} close={close}>
          <div>
            <h2 className="text-[17px] font-bold tracking-tight">{field.label}</h2>
            <small className={ui.note}>
              {field.service} · {field.id}
            </small>
          </div>
          {otpSetting && !remove && <p className={ui.note}>{t('开启后，登录和注册页会在账户邮件可用时提供验证码选项。','Email codes appear on login and signup when account email is configured.')}</p>}
          {remove && (
            <p className="leading-relaxed text-muted-foreground">
              {t(
                '删除后，依赖此配置的服务可能停止工作。',
                'Removing this setting may interrupt dependent services.',
              )}
            </p>
          )}
          <form
            className={ui.stack}
            autoComplete="off"
            method="post"
            onSubmit={(e) => {
              const { password, value } = values(e)
              const draft=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='test'
              if (draft) {
                void run('admin/settings/test',{id:field.id,password,value:booleanSetting?toggle:value},result=>{
                  notify(result.evidence==='configuration' ? t('草稿格式有效，未联系渠道，也未保存。','Draft format checked locally. No provider contacted or setting saved.')
                    : t('草稿密钥的只读请求成功，未保存。','Read-only request using the draft key succeeded. Nothing was saved.'))
                })
                return
              }
              e.currentTarget.reset()
              void run(
                'admin/settings',
                { id: field.id, password, ...(remove ? { remove: true } : { value: booleanSetting ? toggle : value }) },
                () => {
                  edit('')
                  notify(t('配置已更新', 'Setting updated'))
                },
              )
            }}
          >
            {!remove && booleanSetting && <AdminSelect label={otpSetting?t('邮箱验证码登录','Email code sign-in'):t('Google 一键登录','Google One Tap')} value={toggle}
              onChange={setToggle} options={[{value:'false',label:t('关闭','Off')},{value:'true',label:t('开启','On')}]} disabled={busy}/>}
            {!remove && !booleanSetting && (
              <label className={ui.label}>
                {t('新值', 'New value')}
                <Input
                  type={clientId ? 'text' : 'password'}
                  name="value"
                  minLength={field.id.endsWith('_LOCALE') ? 2 : 8}
                  maxLength={2048}
                  autoComplete="off"
                  spellCheck={false}
                  required
                  disabled={busy}
                />
              </label>
            )}
            <label className={ui.label}>
              {t('账户密码', 'Account password')}
              <Input type="password" name="password" autoComplete="off" required disabled={busy} />
            </label>
            <Send operation="admin/settings">{remove ? t('确认删除', 'Confirm removal') : t('验证并保存', 'Verify and save')}</Send>
            {!remove && <AdminButton type="submit" value="test" disabled={busy} variant="secondary">{t('测试草稿（不保存）','Test draft without saving')}</AdminButton>}
          </form>
        </AdminDialog>
      )}
    </>
  )
}

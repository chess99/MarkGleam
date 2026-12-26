import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { AdminButton, AdminSelect, adminStyle as ui } from '../../../components/blocks/admin-controls'
import { Alert } from '../../../components/ui/feedback'
import { Input } from '../../../components/ui/input'
import { Busy, Retry, useRemote, useUi } from '../../../ui/common'
import { api, type Profile } from './profile'

type Resource = { id: string; name: string }
type Choices = {
  accounts: Resource[]
  zones?: Resource[]
  senders?: string[]
  buckets?: string[]
  domains?: string[]
}
const option = (value: string) => ({ value, label: value })
const resource = (item: Resource) => ({ value: item.id, label: item.name })
const label = ui.label + ' [&_input]:font-normal'
const address = (from?: string) => from?.match(/<([^<>]+)>/)?.[1] ?? from ?? ''

export function PickResource({ profile, disabled }: { profile: Profile; disabled: boolean }) {
  const { t } = useUi()
  const { service } = profile,
    email = service === 'email'
  const [accountId, account] = useState(''),
    [zoneId, zone] = useState(''),
    [sender, domain] = useState('')
  const [bucket, bucketName] = useState(''),
    [create, setCreate] = useState(false),
    [cdn, setCdn] = useState('')
  const data = useRemote<Choices>(api, {
    service,
    action: 'options',
    accountId,
    zoneId,
    bucket_name: create ? '' : bucket,
  })
  const { accounts = [], zones = [], senders = [], buckets = [], domains = [] } = data.value ?? {}
  const preferred = address(profile.sender).split('@')[1] || location.hostname.replace(/^www\./, '')
  useEffect(() => {
    if (!data.value) return
    if (!accountId && accounts.length === 1) account(accounts[0].id)
    if (accountId && !zoneId && email) {
      const match = zones.find((v) => preferred === v.name || preferred.endsWith('.' + v.name))
      if (match || zones.length === 1) zone((match ?? zones[0]).id)
    }
    if (!sender && senders.length) domain(senders.includes(preferred) ? preferred : senders[0])
    if (!email && !create && !bucket && buckets.length === 1) bucketName(buckets[0])
    if (!cdn && domains.length) setCdn(domains[0])
  }, [data.value])
  const mismatch = !!profile.sender && !!sender && preferred.toLowerCase() !== sender
  const ready =
    !!data.value &&
    !!accountId &&
    !mismatch &&
    (email ? !!sender : create || (!!bucket && (!domains.length || !!cdn)))
  const choose = t('请选择', 'Choose…')
  return (
    <>
      {data.error ? (
        <Retry {...data} />
      ) : !data.value ? (
        <Busy />
      ) : (
        <>
          <AdminSelect
            name="accountId"
            label={t('Cloudflare 账户', 'Cloudflare account')}
            value={accountId}
            options={[{ value: '', label: choose }, ...accounts.map(resource)]}
            onChange={(v) => {
              account(v)
              zone('')
              domain('')
              bucketName('')
              setCdn('')
              setCreate(false)
            }}
          />
          {!accounts.length && (
            <p className={ui.note}>
              {t('没有可用的账户，请检查授权范围。', 'No accounts available. Check the granted permissions.')}
            </p>
          )}
          {accountId && email && (
            <>
              <AdminSelect
                name="zoneId"
                label={t('站点域名', 'Zone')}
                value={zoneId}
                options={[{ value: '', label: choose }, ...zones.map(resource)]}
                onChange={(v) => {
                  zone(v)
                  domain('')
                }}
              />
              {senders.length > 0 ? (
                <>
                  <AdminSelect
                    label={t('发信域名', 'Sending domain')}
                    value={sender}
                    options={senders.map(option)}
                    onChange={domain}
                  />
                  <label className={label}>
                    {t('发件人', 'Sender')}
                    <Input
                      key={sender}
                      name="sender_email"
                      readOnly={profile.sender !== undefined}
                      defaultValue={profile.sender ?? 'noreply@' + sender}
                      required
                      maxLength={340}
                    />
                  </label>
                  {mismatch && (
                    <Alert tone="danger">
                      {t(
                        '请选择与部署发件地址一致的域名。',
                        'Choose the domain matching the deployed sender address.',
                      )}
                    </Alert>
                  )}
                  <p className={ui.note}>
                    {t(
                      '可按“名称 <邮箱>”填写，地址须属于已启用的发信域名。',
                      'Use an address on an enabled sending domain. A display name is optional, e.g. Name <email>.',
                    )}
                  </p>
                </>
              ) : (
                (!zones.length || zoneId) && (
                  <Alert>
                    {t(
                      '未找到已启用的发信域名。请先在 Cloudflare 配置发信与 DNS。',
                      'No sending domain is enabled. Set up Email Sending and DNS in Cloudflare.',
                    )}
                    <div className={ui.group}>
                      <a
                        className="underline"
                        target="_blank"
                        rel="noreferrer"
                        href="https://dash.cloudflare.com/?to=/:account/email-service/sending"
                      >
                        {t('打开控制台', 'Open dashboard')}
                      </a>
                      <AdminButton type="button" onClick={data.reload}>
                        <RefreshCw />
                        {t('重新读取', 'Reload')}
                      </AdminButton>
                    </div>
                  </Alert>
                )
              )}
            </>
          )}
          {accountId && !email && (
            <>
              <AdminSelect
                name="bucket_name"
                label={t('存储桶', 'Bucket')}
                value={create ? '+' : bucket}
                options={[
                  { value: '', label: choose },
                  ...buckets.map(option),
                  { value: '+', label: t('新建私有存储桶', 'Create a private bucket') },
                ]}
                onChange={(v) => {
                  setCreate(v === '+')
                  bucketName(v === '+' ? '' : v)
                  setCdn('')
                }}
              />
              {create && (
                <>
                  <input type="hidden" name="create" value="1" />
                  <label className={label}>
                    {t('新存储桶名称', 'New bucket name')}
                    <Input
                      name="newBucket"
                      required
                      minLength={3}
                      maxLength={63}
                      pattern="[a-z0-9][a-z0-9\-]+[a-z0-9]"
                      placeholder="project-media"
                    />
                  </label>
                  <p className={ui.note}>
                    {t(
                      '保存时会在所选账户创建存储桶，存储和访问可能产生费用。',
                      'Saving creates a bucket in the selected account. Storage and requests may incur charges.',
                    )}
                  </p>
                </>
              )}
              {(bucket || create) && (
                <>
                  <label className={label}>
                    {t('上传目录', 'Upload directory')}
                    <Input name="upload_path" defaultValue="uploads" maxLength={128} />
                  </label>
                  {domains.length > 0 ? (
                    <>
                      <Alert>
                        {t(
                          '这个桶已开放公网访问，作品可通过链接查看。请勿存放隐私文件。',
                          'This bucket is public. Anyone with a link can view stored media. Keep private files elsewhere.',
                        )}
                      </Alert>
                      <AdminSelect
                        name="domain"
                        label={t('公开域名', 'Public domain')}
                        value={cdn}
                        options={domains.map(option)}
                        onChange={setCdn}
                      />
                    </>
                  ) : (
                    !profile.siteFilesLocked && (
                      <>
                        <label className="flex items-start gap-2 text-sm">
                          <input type="checkbox" name="siteFiles" className="mt-1" />
                          {t(
                            '同时用于站点文件（头像、文章图片、工单附件）',
                            'Also store avatars, article images and ticket attachments here',
                          )}
                        </label>
                        <p className={ui.note}>
                          {t(
                            '请保持桶为私有。切换存储不迁移旧文件，先迁移数据再切换。',
                            'Keep the bucket private. Switching does not migrate existing files. Copy them first.',
                          )}
                        </p>
                      </>
                    )
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
      <AdminButton variant="default" type="submit" disabled={!ready || disabled}>
        {create ? t('创建并连接', 'Create and connect') : t('确认连接', 'Confirm connection')}
      </AdminButton>
    </>
  )
}

export function Manual({ profile }: { profile: Profile }) {
  const { t } = useUi()
  const email = profile.service === 'email'
  return email ? (
    <>
      <label className={label}>
        {t('账户 ID', 'Account ID')}
        <Input required name="account_id" pattern="[0-9a-fA-F]{32}" maxLength={32} autoComplete="off" />
      </label>
      <label className={label}>
        {t('发件人', 'Sender')}
        <Input
          name="sender_email"
          required
          readOnly={profile.sender !== undefined}
          defaultValue={profile.sender}
          placeholder="Studio <noreply@example.com>"
          maxLength={340}
        />
      </label>
      <label className={label}>
        {t('发信 API 令牌', 'Email API token')}
        <Input type="password" name="api_token" required autoComplete="off" minLength={8} maxLength={8192} />
      </label>
    </>
  ) : (
    <>
      <label className={label}>
        {t('R2 S3 端点', 'R2 S3 endpoint')}
        <Input required type="url" name="endpoint" placeholder="https://<account>.r2.cloudflarestorage.com" />
      </label>
      <label className={label}>
        {t('存储桶', 'Bucket')}
        <Input required name="bucket_name" minLength={3} maxLength={63} />
      </label>
      <label className={label}>
        {t('上传目录', 'Upload directory')}
        <Input name="upload_path" defaultValue="uploads" maxLength={128} />
      </label>
      <label className={label}>
        {t('公开域名（可选）', 'Public domain (optional)')}
        <Input name="domain" placeholder="https://media.example.com" />
      </label>
      <p className={ui.note}>
        {t(
          '留空时通过站内鉴权读取作品。请在 Cloudflare 确认桶的公开状态。',
          'Leave blank to serve media through authenticated site requests. Check bucket visibility in Cloudflare.',
        )}
      </p>
      <label className={label}>
        Access Key ID
        <Input required type="password" name="access_key" minLength={8} maxLength={128} autoComplete="off" />
      </label>
      <label className={label}>
        Secret Access Key
        <Input required type="password" name="secret_key" minLength={16} maxLength={512} autoComplete="off" />
      </label>
    </>
  )
}

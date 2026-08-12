import { LogOut, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import { deleteAccount, formatMembershipDate, signOut } from '../lib/account'
import { useAppStore } from '../store'
import { useAccount } from './AccountProvider'
import { LoginModal } from './LoginModal'
import { Modal } from './Modal'

export function AccountMenu() {
  const locale = useAppStore((state) => state.locale)
  const { user, membership, refresh } = useAccount()
  const [open, setOpen] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const zh = locale === 'zh-CN'
  const ja = locale === 'ja'
  const label = user ? user.name : zh ? '登录' : ja ? 'ログイン' : 'Sign in'
  const pricingPath = locale === 'en' ? '/en/pricing/' : locale === 'ja' ? '/ja/pricing/' : '/pricing/'

  if (!user) return <><button className="account-trigger" type="button" onClick={() => setLoginOpen(true)}><UserRound size={17} /><span>{label}</span></button>{loginOpen && <LoginModal source="settings" onClose={() => setLoginOpen(false)} />}</>

  const handleSignOut = async () => {
    try {
      await signOut()
      await refresh()
      setOpen(false)
    } catch {
      window.alert(zh ? '退出失败，请稍后重试。' : ja ? 'ログアウトできませんでした。もう一度お試しください。' : 'Sign out failed. Please try again.')
    }
  }
  const handleDelete = async () => {
    const message = zh ? '确定删除账号吗？会员和登录数据将永久删除，文档仍保留在本地。' : ja ? 'アカウントを削除しますか？会員・ログインデータは完全に削除されます。文書は端末に残ります。' : 'Delete this account? Membership and sign-in data will be permanently removed; local documents remain.'
    if (!window.confirm(message)) return
    try {
      await deleteAccount()
      await refresh()
      setOpen(false)
    } catch {
      window.alert(zh ? '删除失败，请重新登录后再试。' : ja ? '削除できませんでした。再度ログインしてお試しください。' : 'Deletion failed. Please sign in again and retry.')
    }
  }

  return <>
    <button className="account-trigger" type="button" onClick={() => setOpen(true)}>{user.image ? <img src={user.image} alt="" /> : <UserRound size={17} />}<span>{membership?.plan === 'pro' ? 'PRO' : label}</span></button>
    {open && <Modal title={zh ? '账号与会员' : ja ? 'アカウントと会員' : 'Account & membership'} onClose={() => setOpen(false)} closeLabel={zh ? '关闭' : ja ? '閉じる' : 'Close'} compact>
      <div className="account-panel"><strong>{user.name}</strong><span>{user.email}</span><div className="account-membership"><b>{membership?.plan === 'pro' ? 'PRO' : zh ? '免费版' : ja ? '無料' : 'Free'}</b>{membership?.expiresAt ? <span>{zh ? '有效期至' : ja ? '有効期限' : 'Valid until'} {formatMembershipDate(membership.expiresAt, locale)}</span> : null}</div><a href={pricingPath}>{zh ? '查看定价与权益' : ja ? '価格と特典を見る' : 'View pricing and benefits'}</a><button type="button" onClick={handleSignOut}><LogOut size={16} />{zh ? '退出登录' : ja ? 'ログアウト' : 'Sign out'}</button><button type="button" className="danger" onClick={handleDelete}><Trash2 size={16} />{zh ? '删除账号' : ja ? 'アカウントを削除' : 'Delete account'}</button></div>
    </Modal>}
  </>
}

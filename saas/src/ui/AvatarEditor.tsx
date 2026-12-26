import { ImageUploader } from './ImageUploader'
import { useUi } from './common'
export function AvatarEditor(){
  const {state:{user},refresh,t}=useUi()
  if(!user)return null
  return <section className="grid gap-2">{user.avatarId&&<img className="size-16 rounded-full object-cover" alt={t('当前头像','Current avatar')} src={'/api/account/avatar/'+user.avatarId}/>}
    <ImageUploader url="/api/account/avatar" label={t('上传头像','Upload profile image')} onUpload={refresh}/></section>
}

import { sql } from 'drizzle-orm'
import { readOnly } from './db/repo.ts'
import { actor,audit,fileSession,imageResponse,uid,upload,type FileStores } from './media-files.ts'
import { check } from './model.ts'
import type { RelationalDb } from './storage.ts'

export async function avatar(db:RelationalDb,req:Request,files:FileStores) {
  const path=new URL(req.url).pathname,base='/api/account/avatar',session=await fileSession(req)
  if(req.method==='POST'&&path===base)return upload(db,req,files.avatars,{workspaces:[]},async repo=>(await actor(repo,db,session)).user.id,
    async (repo,user,id,size,hash)=>{
      const [previous] = await repo.rows(sql`SELECT avatar_id FROM users WHERE id=${user}`)
      repo.writes.push({query:sql`UPDATE users SET avatar_id=${id},avatar_size=${size},avatar_digest=${hash} WHERE id=${user}`,expected:1})
      audit(repo,user,'account.avatar',user)
      return previous?.avatar_id ? String(previous.avatar_id) : undefined
    })
  const id=path.slice(base.length+1)
  check(req.method==='GET'&&path===base+'/'+id&&uid.test(id),'Avatar not found',404)
  const row=await readOnly(db,async repo=>{
    const {user}=await actor(repo,db,session)
    return (await repo.rows(sql`SELECT avatar_size AS size, avatar_digest AS digest FROM users WHERE id=${user.id} AND avatar_id=${id}`))[0]
  },{workspaces:[]})
  check(row,'Avatar not found',404)
  return imageResponse(files.avatars,id,{size:row.size,digest:row.digest})
}

import { sql } from 'drizzle-orm'
import { readOnly, type Repo } from '../../../platform/db/repo.ts'
import { check } from '../../../platform/model.ts'
import { actor, audit, fileSession, imageResponse, uid, upload, type FileStores } from '../../../platform/media-files.ts'
import type { RelationalDb } from '../../../platform/storage.ts'

export async function ticketFiles(db:RelationalDb,req:Request,stores:FileStores) {
  const match=/^\/api\/tickets\/([\w-]{1,80})\/attachments(?:\/([a-f0-9-]{36}))?$/.exec(new URL(req.url).pathname)
  check(match,'附件不存在',404)
  const [,ticket,file]=match
  const session=await fileSession(req)
  const authorize=async(repo:Repo,writing=false)=>{
    const {user,may,selection}=await actor(repo,db,session)
    // 客服可以跨工作区操作，必须同时观察客服权限与工单归属工作区，避免关单和附件数竞争。
    const [row]=await selection.owned<{userId:string;status:string}>('tickets',
      sql`WHERE id=${ticket}`,sql`user_id,status`)
    check(row && (row.userId===user.id||may('ticket.respond')),'工单不存在',404)
    if(writing){
      check(row.status!=='closed','已关闭的工单不接受附件',409)
      const [count]=await repo.rows(sql`SELECT COUNT(*) AS n FROM ticket_files WHERE ticket_id=${ticket}`)
      check(Number(count.n)<12,'此工单最多 12 个附件',409)
    }
    return user.id
  }
  if(req.method==='GET'){
    if(!file)return Response.json(await readOnly(db,async repo=>{await authorize(repo)
      return {items:await repo.rows(sql`SELECT id,size,created_at FROM ticket_files WHERE ticket_id=${ticket} ORDER BY created_at,id`)}
    },{workspaces:[]}))
    check(uid.test(file),'附件不存在',404)
    const row=await readOnly(db,async repo=>{await authorize(repo);return (await repo.rows(sql`SELECT size,digest FROM ticket_files WHERE ticket_id=${ticket} AND id=${file}`))[0]},{workspaces:[]})
    check(row,'附件不存在',404)
    return imageResponse(stores.tickets,file,{size:row.size,digest:row.digest},true)
  }
  check(req.method==='POST'&&!file,'不支持的请求',405)
  return upload(db,req,stores.tickets,{workspaces:[]},repo=>authorize(repo,true),(repo,user,id,size,hash)=>{
    repo.writes.push({query:sql`INSERT INTO ticket_files(id,ticket_id,user_id,size,digest,created_at)
      VALUES(${id},${ticket},${user},${size},${hash},${Date.now()})`,expected:1})
    audit(repo,user,'ticket.attachment',ticket)
  })
}

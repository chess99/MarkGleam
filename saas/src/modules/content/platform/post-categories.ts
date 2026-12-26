import { sql } from 'drizzle-orm'
import type { RelationalDb } from '../../../platform/storage.ts'
import { access, readOnly } from '../../../platform/db/repo.ts'
import { actor,audit,fileSession,jsonInput } from '../../../platform/media-files.ts'
import { check,throttle } from '../../../platform/model.ts'

const nameOf=(value:unknown)=>{
  const name=typeof value==='string'?value.trim().normalize('NFC'):''
  check(name.length>0&&name.length<=40&&!/[\p{C}]/u.test(name),'Invalid category name')
  return name
}
type CatalogRow={id:string;name:string;key:string;active:boolean}
export async function postCategories(db:RelationalDb,req:Request) {
  const session=await fileSession(req)
  if(req.method==='GET')return Response.json(await readOnly(db,async repo=>{
    const {user,may}=await actor(repo,db,session)
    check(may('post.publish'),'Editorial access required',403)
    const rows=await repo.rows(sql`SELECT id,name,retired_at FROM post_categories ${user.role==='admin'?sql``:sql`WHERE retired_at IS NULL`} ORDER BY name,id`)
    return {items:rows.map(r=>({id:r.id,name:r.name,active:r.retired_at==null}))}
  },{global:true}))
  check(req.method==='POST','Method not allowed',405)
  const user=await readOnly(db,async repo=>(await actor(repo,db,session)).user,{workspaces:[]})
  check(user.role==='admin','Only administrators can manage the category catalog',403)
  await throttle(db,'post-category:'+user.id,60)
  const input=await jsonInput(req)
  return Response.json(await access(db,async repo=>{
    const {user:operator}=await actor(repo,db,session)
    check(operator.id===user.id&&operator.role==='admin','Only administrators can manage the category catalog',403)
    const id=typeof input.id==='string'?input.id:''
    const action=input.action
    check(action==='save'||action==='retire'||action==='restore','Invalid category operation')
    const [row]=id?await repo.rows(sql`SELECT id,name,key,retired_at FROM post_categories WHERE id=${id}`):[]
    check(!id||row,'Category not found',404)
    check(action==='save'||row,'Category not found',404)
    const now=Date.now()
    if(action==='retire'||action==='restore'){
      const active=action==='restore'
      const changed=(row.retired_at==null)!==active
      if(changed){
        repo.writes.push({query:sql`UPDATE post_categories SET retired_at=${active?null:now} WHERE id=${id}
          AND ${row.retired_at==null?sql`retired_at IS NULL`:sql`retired_at=${row.retired_at}`}`,expected:1})
        audit(repo,user.id,'editorial.category.'+action,id)
      }
      return {id,name:String(row.name),key:String(row.key),active} satisfies CatalogRow
    }
    const name=nameOf(input.name),key=name.toLowerCase()
    check(!id||row.retired_at==null,'Restore the category before renaming it',409)
    const duplicate=await repo.rows(sql`SELECT id FROM post_categories WHERE key=${key} AND id<>${id}`)
    check(!duplicate.length,'That category name already exists',409)
    const target=id||crypto.randomUUID()
    if(id){
      const priorKey=String(row.key),priorName=String(row.name)
      repo.writes.push({query:sql`UPDATE post_categories SET name=${name},key=${key} WHERE id=${id} AND key=${priorKey} AND name=${priorName}`,expected:1})
      if(priorKey!==key){
        const [n]=await repo.rows(sql`SELECT COUNT(*) AS n FROM post_categories`)
        check(Number(n.n)<200,'Category catalog is full',409)
        repo.writes.push({query:sql`INSERT INTO post_categories(id,name,key,created_at,retired_at)
        VALUES(${crypto.randomUUID()},${priorName},${priorKey},${now},${now})`,expected:1})
      }
    }else {
      const [n]=await repo.rows(sql`SELECT COUNT(*) AS n FROM post_categories`)
      check(Number(n.n)<200,'Category catalog is full',409)
      repo.writes.push({query:sql`INSERT INTO post_categories(id,name,key,created_at) VALUES(${target},${name},${key},${now})`,expected:1})
    }
    audit(repo,user.id,'editorial.category.'+(id?'rename':'create'),target)
    return {id:target,name,key,active:true} satisfies CatalogRow
  },{global:true,queueKey:'post-categories'}))
}

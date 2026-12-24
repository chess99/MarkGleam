import { sql } from 'drizzle-orm'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { postCategories } from './post-categories.ts'
import { access, type Repo } from './db/repo.ts'
import { check, throttle, type Input } from './model.ts'
import { actor, audit, fileSession, imageResponse, jsonInput, uid, upload, type FileStores } from './media-files.ts'
import type { RelationalDb } from './storage.ts'

import type { Row } from './db/runtime.ts'

const one = async(repo:Repo,q:ReturnType<typeof sql>):Promise<Row|undefined>=>(await repo.rows(q))[0]
const work=(repo:Repo,id:string)=>one(repo,sql`SELECT * FROM post_works WHERE id=${id}`)
const legacy=(repo:Repo,id:string)=>one(repo,sql`SELECT * FROM posts WHERE id=${id}`)
const revision=(repo:Repo,id:string,seq:number)=>one(repo,sql`SELECT * FROM post_revisions WHERE post_id=${id} AND seq=${seq}`)
const entry=(r: Record<string,unknown>)=>({title:r.title,body:r.body,category:r.category||'',cover:r.cover||''})
function field(v:unknown,max:number,required=false) {
  check((typeof v==='string' || v===undefined) && (!required || typeof v==='string' && v.trim()) &&
    (typeof v!=='string' || v.length<=max),'文章字段不完整或过长');return typeof v==='string'?v:''
}
function document(input:Input) {
  const title=field(input.title,200,true).trim(),slug=field(input.slug,120,true).trim().toLowerCase()
  const body=field(input.body,50000),category=field(input.category,40).trim().normalize('NFC'),cover=field(input.cover,36)
  check(/^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u.test(slug),'请使用字母、汉字、数字和连字符命名文章路径')
  const refs=new Set<string>()
  if(cover){check(uid.test(cover),'封面无效');refs.add(cover)}
  const tree=fromMarkdown(body)
  const stack: (typeof tree | typeof tree.children[number])[]=[tree]
  while(stack.length){
    const n=stack.pop()!
    if('children' in n)stack.push(...n.children)
    if(n.type==='image'){
      const id=n.url.startsWith('/api/blog-images/')?n.url.slice(17):''
      check(uid.test(id),'正文图片必须通过本文章的插图按钮添加');refs.add(id)
    }
    check(n.type!=='imageReference','请直接插入文章图片')
    if(n.type==='link'||n.type==='definition')check(!/^\/api\//i.test(n.url),'文章不能链接私有接口')
  }
  check(refs.size<=32,'每版文章最多使用 32 张图片')
  return {title,slug,body,category,cover,images:[...refs]}
}
type Doc=ReturnType<typeof document>
function addRevision(repo:Repo,id:string,seq:number,user:string,d:Doc,now:number) {
  repo.writes.push({query:sql`INSERT INTO post_revisions(id,post_id,seq,user_id,title,body,category,cover,images_json,created_at)
    VALUES(${crypto.randomUUID()},${id},${seq},${user},${d.title},${d.body},${d.category||null},${d.cover||null},${JSON.stringify(d.images)},${now})`,expected:1})
}
export async function editorial(db:RelationalDb,req:Request,stores:FileStores) {
  const url=new URL(req.url),path=url.pathname
  if(path.startsWith('/api/blog-images/')){
    const id=path.slice('/api/blog-images/'.length)
    check(req.method==='GET'&&uid.test(id),'图片不存在',404)
    const row=await access(db,async repo=>one(repo,sql`SELECT i.size,i.digest,r.images_json FROM post_images i
      JOIN post_works w ON i.post_id=w.id JOIN post_revisions r ON r.post_id=w.id AND r.seq=w.published
      JOIN posts p ON p.id=w.id WHERE i.id=${id}`),{global:true})
    check(row && (JSON.parse(String(row.images_json)) as string[]).includes(id),'图片不存在',404)
    return imageResponse(stores.blog,id,{size:row.size,digest:row.digest})
  }
  if(path==='/api/editorial/categories')return postCategories(db,req)
  const match=/^\/api\/editorial(?:\/([\w-]{1,80})(?:\/(publish|archive|images)(?:\/([a-f0-9-]{36}))?)?)?$/.exec(path)
  check(match,'接口不存在',404)
  const [,id,action,file]=match
  const session=await fileSession(req)
  const who=async(repo:Repo)=>{
    const {user,may}=await actor(repo,db,session)
    check(may('post.publish'),'需要文章编辑权限',403)
    return {user,may}
  }
  const authorize=async(repo:Repo)=>{
    const auth=await who(repo), w=await work(repo,id),p=w?undefined:await legacy(repo,id)
    check((w || p) && (auth.user.role==='admin'||(w??p)?.user_id===auth.user.id),'文章不存在',404)
    return {...auth,w,p}
  }
  if(req.method==='GET'){
    if(file){
      check(action==='images' && uid.test(file),'图片不存在',404)
      const row=await access(db,async repo=>{await authorize(repo);return one(repo,sql`SELECT size,digest FROM post_images WHERE id=${file} AND post_id=${id}`)})
      check(row,'图片不存在',404);return imageResponse(stores.blog,file,{size:row.size,digest:row.digest})
    }
    check(!action,'接口不存在',404)
    return Response.json(await access(db,async repo=>{
      if(!id){
        const {user}=await who(repo), query=field(url.searchParams.get('query')??'',254).trim().toLowerCase().replace(/[!%_]/g,'!$&')
        const offset=Number(url.searchParams.get('offset')||0)
        check(Number.isSafeInteger(offset)&&offset>=0,'分页无效')
        const base=sql`FROM (SELECT w.id,w.slug,r.title,w.user_id,w.head,w.published,w.archived_at,w.updated_at
          FROM post_works w JOIN post_revisions r ON r.post_id=w.id AND r.seq=w.head
          UNION ALL SELECT p.id,p.slug,p.title,p.user_id,0,0,NULL,p.updated_at FROM posts p
          WHERE NOT EXISTS(SELECT 1 FROM post_works w WHERE w.id=p.id)) all_posts
          WHERE (lower(slug) LIKE ${'%'+query+'%'} ESCAPE '!' OR lower(title) LIKE ${'%'+query+'%'} ESCAPE '!')
          ${user.role==='admin'?sql``:sql`AND user_id=${user.id}`}`
        const items=await repo.rows(sql`SELECT id,slug,title,head,published,archived_at ${base} ORDER BY updated_at DESC,id LIMIT 20 OFFSET ${offset}`)
        return {items,total:Number((await one(repo,sql`SELECT COUNT(*) AS n ${base}`))!.n)}
      }
      const {w,p}=await authorize(repo)
      if(!w){check(p,'文章不存在',404);return {id,slug:p.slug,...entry(p),version:-Number(p.updated_at),head:0,published:0,history:[],images:[]}}
      const selected=Number(url.searchParams.get('revision')??w.head)
      check(Number.isSafeInteger(selected)&&selected>=1,'版本无效')
      const rev=await revision(repo,id,selected);check(rev,'版本不存在',404)
      const history=await repo.rows(sql`SELECT seq,title,created_at FROM post_revisions WHERE post_id=${id} AND seq<=${selected} ORDER BY seq DESC LIMIT 25`)
      const images=await repo.rows(sql`SELECT id,size FROM post_images WHERE post_id=${id} ORDER BY created_at DESC,id`)
      return {id,slug:w.slug,...entry(rev),version:w.version,head:w.head,selected,published:w.published,archived:!!w.archived_at,history,images}
    }))
  }
  check(req.method==='POST'&&!file,'不支持的请求',405)
  if(action==='images'){
    return upload(db,req,stores.blog,async repo=>{
      const {user,w}=await authorize(repo)
      check(w&&!w.archived_at,'请先保存草稿或恢复归档文章',409)
      check(Number((await one(repo,sql`SELECT COUNT(*) AS n FROM post_images WHERE post_id=${id}`))!.n)<48,'此文章的图片库已满',409)
      return user.id
    },(repo,user,file,size,hash)=>{
      repo.writes.push({query:sql`INSERT INTO post_images(id,post_id,user_id,size,digest,created_at) VALUES(${file},${id},${user},${size},${hash},${Date.now()})`,expected:1})
      audit(repo,user,'editorial.upload',id)
    })
  }
  const user=await access(db,who);await throttle(db,'editorial:'+user.user.id,60)
  const input=await jsonInput(req)
  return Response.json(await access(db,async repo=>{
    const {user,may,w,p}=id?await authorize(repo):{...await who(repo),w:undefined,p:undefined}
    const now=Date.now(), key=id||crypto.randomUUID()
    check(!id || input.version===(w?Number(w.version):-Number(p!.updated_at)),'文章版本已变化，请重新打开编辑器',409)
    if(!action){
      const d=document(input)
      if(d.category){
        const [catalog]=await repo.rows(sql`SELECT retired_at FROM post_categories WHERE key=${d.category.toLowerCase()}`)
        if(catalog?.retired_at!=null) {
          const prior=w?await revision(repo,key,Number(w.head)):p
          check(prior?.category===d.category,'Choose an active category',409)
        }
      }
      if(id)check((w??p!).slug===d.slug,'已有文章不能更改永久路径',409)
      else check(!(await one(repo,sql`SELECT id FROM posts WHERE slug=${d.slug} UNION ALL SELECT id FROM post_works WHERE slug=${d.slug}`)),'此路径已被使用',409)
      if(d.images.length){
        check(w && (await repo.rows(sql`SELECT id FROM post_images WHERE post_id=${key} AND id IN (${sql.join(d.images.map(v=>sql`${v}`),sql`,`)})`)).length===d.images.length,'图片不属于此文章',409)
      }
      const head=w?Number(w.head)+1:p?2:1,version=w?Number(w.version)+1:1
      if(!w){
        repo.writes.push({query:sql`INSERT INTO post_works(id,user_id,slug,head,published,version,created_at,updated_at)
          VALUES(${key},${p?.user_id??user.id},${d.slug},${head},${p?1:null},${version},${Number(p?.created_at??now)},${now})`,expected:1})
        if(p)addRevision(repo,key,1,String(p.user_id),{title:String(p.title),slug:d.slug,body:String(p.body),category:String(p.category??''),cover:'',images:[]},Number(p.updated_at))
      } else repo.writes.push({query:sql`UPDATE post_works SET head=${head},version=${version},archived_at=NULL,updated_at=${now} WHERE id=${key} AND version=${input.version}`,expected:1})
      addRevision(repo,key,head,user.id,d,now)
      audit(repo,user.id,'editorial.save',key)
      return {id:key,version,head,published:w?.published??(p?1:null)}
    }
    check(w,'请先保存文章草稿',409)
    const version=Number(w.version)+1
    if(action==='publish'){
      const r=await revision(repo,key,Number(w.head));check(r && String(r.body).trim(),'发布前请填写正文')
      repo.writes.push({query:sql`INSERT INTO posts(id,user_id,slug,title,body,category,created_at,updated_at)
        VALUES(${key},${w.user_id},${w.slug},${r.title},${r.body},${r.category},${w.created_at},${now})
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,category=excluded.category,updated_at=excluded.updated_at`,expected:1})
    }else{
      check(action==='archive' && may('post.remove'),'需要文章归档权限',403)
      if(w.published!=null)repo.writes.push({query:sql`DELETE FROM posts WHERE id=${key}`,expected:1})
    }
    repo.writes.push({query:sql`UPDATE post_works SET published=${action==='publish'?w.head:null},archived_at=${action==='archive'?now:null},
      version=${version},updated_at=${now} WHERE id=${key} AND version=${input.version}`,expected:1})
    audit(repo,user.id,'editorial.'+action,key)
    return {id:key,head:w.head,version,published:action==='publish'?w.head:null}
  }))
}
